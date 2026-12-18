//! Local transcription of WhatsApp voice notes.
//!
//! The page reads the Opus bytes through WhatsApp's own media download
//! (`msg.downloadMedia`), which does not play the note, and sends them here.
//! whisper.cpp runs on this machine. Nothing is uploaded for transcription.
//! The speech model is fetched once, into the app data directory, the first
//! time a note is transcribed.
//!
//! Module names and the "download does not mark the note as played" property
//! follow the research in arthurdorigueto/whatsapp-transcribe (MIT),
//! `docs/research/whatsapp-web.md`. The code here is not copied from that
//! project. If those module names move, the button reports an error instead of
//! falling back to playback, so a voice note is not marked as played by accident.

mod audio;
mod engine;
mod model;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{OnceLock, mpsc};

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as B64;
use gettextrs::gettext;
use gtk::gio;
use gtk::prelude::{Cast, GtkApplicationExt, SettingsExt};
use serde::Serialize;

use model::ModelChoice;

/// IPC payload caps. Audio stays in memory for the request and is never written
/// to disk; these limits reject an oversized page message before decode.
const MAX_AUDIO_BYTES: usize = 8 * 1024 * 1024;
const MAX_B64_CHARS: usize = MAX_AUDIO_BYTES.saturating_mul(4) / 3 + 8;
const MAX_ID_CHARS: usize = 512;
const MAX_MIME_CHARS: usize = 128;

/// Set when Preferences deletes the model files, so the worker drops the
/// in-memory whisper context on its next turn.
static FORGET_MODEL: AtomicBool = AtomicBool::new(false);

/// Whisper language codes offered in Preferences, in combo order.
/// `"auto"` asks the model to detect the language. Every code is multilingual
/// (there is no `.en` model), so Spanish works on auto and on the explicit choice.
pub(crate) const LANGUAGE_VALUES: &[&str] = &[
    "auto", "es", "en", "pt", "ca", "gl", "eu", "fr", "de", "it", "nl",
];

/// Why a request did not produce a transcript. Logged; the page sees a
/// translated sentence and never the audio or the transcript.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Fail {
    Disabled,
    NotAudio,
    Decode,
    TooBig,
    Download,
    BadModel,
    Load,
    Inference,
    Empty,
}

struct Job {
    request_id: String,
    message_id: String,
    browser_id: i32,
    audio: Vec<u8>,
    model: ModelChoice,
    language: String,
    model_dir: PathBuf,
}

#[derive(Clone)]
enum Update {
    Phase {
        request_id: String,
        message_id: String,
        browser_id: i32,
        phase: &'static str,
    },
    Done {
        request_id: String,
        message_id: String,
        browser_id: i32,
        text: String,
        truncated: bool,
    },
    Failed {
        request_id: String,
        message_id: String,
        browser_id: i32,
        fail: Fail,
    },
}

/// Strings the injected script needs. Built from gettext so the button follows
/// the application language (a language change already requires a restart).
struct VoiceStrings {
    enabled: bool,
    label: String,
    working: String,
    downloading: String,
    loading: String,
    not_found: String,
    view_once: String,
    not_voice: String,
    no_audio: String,
    too_big: String,
    max_bytes: u64,
}

/// Accept a transcription request from the WhatsApp page.
///
/// Runs the decode and the model on a background thread. Progress and the
/// transcript are injected back into the same browser as a DOM event.
pub(crate) fn request_transcription(
    browser_id: i32,
    request_id: String,
    message_id: String,
    mime: String,
    audio_base64: String,
) {
    let settings = gio::Settings::new(crate::application::APP_ID);
    if !settings.boolean("enable-voice-transcription") {
        post(Update::Failed {
            request_id,
            message_id,
            browser_id,
            fail: Fail::Disabled,
        });
        return;
    }
    if request_id.chars().count() > MAX_ID_CHARS
        || message_id.chars().count() > MAX_ID_CHARS
        || mime.len() > MAX_MIME_CHARS
    {
        log::warn!("voice request ignored: field exceeds the IPC cap");
        return;
    }
    if audio_base64.len() > MAX_B64_CHARS {
        post(Update::Failed {
            request_id,
            message_id,
            browser_id,
            fail: Fail::TooBig,
        });
        return;
    }
    if !mime_ok(&mime) {
        post(Update::Failed {
            request_id,
            message_id,
            browser_id,
            fail: Fail::NotAudio,
        });
        return;
    }
    let audio = match B64.decode(audio_base64.as_bytes()) {
        Ok(bytes) if bytes.len() <= MAX_AUDIO_BYTES => bytes,
        Ok(_) => {
            post(Update::Failed {
                request_id,
                message_id,
                browser_id,
                fail: Fail::TooBig,
            });
            return;
        }
        Err(e) => {
            log::warn!("voice request: bad base64: {e}");
            post(Update::Failed {
                request_id,
                message_id,
                browser_id,
                fail: Fail::Decode,
            });
            return;
        }
    };
    let language = normalize_language(settings.string("voice-transcription-language").as_str());
    let job = Job {
        request_id,
        message_id,
        browser_id,
        audio,
        model: ModelChoice::parse(settings.string("voice-transcription-model").as_str()),
        language: language.to_string(),
        model_dir: model_dir(),
    };
    let Some(tx) = sender() else {
        post(Update::Failed {
            request_id: job.request_id,
            message_id: job.message_id,
            browser_id,
            fail: Fail::Inference,
        });
        return;
    };
    if tx.send(job).is_err() {
        log::warn!("voice thread is gone");
    }
}

/// Push the current preference into one browser's page (on load).
pub(crate) fn apply_config_to_browser(browser: &cef::Browser) {
    use cef::{CefString, ImplBrowser, ImplFrame};
    let script = config_script_from_settings();
    if let Some(frame) = browser.main_frame() {
        frame.execute_java_script(
            Some(&CefString::from(script.as_str())),
            Some(&CefString::from("karere://voice")),
            0,
        );
    }
}

/// Preference snapshot injected into the page. The script shows no button
/// until `enabled` is true.
pub(crate) fn config_script_from_settings() -> String {
    let settings = gio::Settings::new(crate::application::APP_ID);
    let strings = VoiceStrings {
        enabled: settings.boolean("enable-voice-transcription"),
        label: gettext("Transcribe"),
        working: gettext("Transcribing…"),
        downloading: gettext("Downloading speech model…"),
        loading: gettext("Loading speech model…"),
        not_found: gettext("Couldn't find this voice message. Scroll it into view and try again."),
        view_once: gettext("View-once voice messages are not transcribed."),
        not_voice: gettext("This is not a voice message."),
        no_audio: gettext("Couldn't read this voice message."),
        too_big: gettext("This voice message is too large to transcribe."),
        max_bytes: MAX_AUDIO_BYTES as u64,
    };
    config_script(&strings)
}

fn config_script(s: &VoiceStrings) -> String {
    let value = serde_json::json!({
        "enabled": s.enabled,
        "label": s.label,
        "working": s.working,
        "downloading": s.downloading,
        "loading": s.loading,
        "notFound": s.not_found,
        "viewOnce": s.view_once,
        "notVoice": s.not_voice,
        "noAudio": s.no_audio,
        "tooBig": s.too_big,
        "maxBytes": s.max_bytes,
    });
    format!(
        "window.__karereVoice={value};window.dispatchEvent(new CustomEvent('karere:voice-config'));"
    )
}

/// Human-readable list of models on disk, for the Preferences row.
pub(crate) fn downloaded_models_summary() -> String {
    let installed = model::installed(&model_dir());
    if installed.is_empty() {
        return gettext("No speech model downloaded");
    }
    installed
        .into_iter()
        .map(|(choice, bytes)| {
            let name = match choice {
                ModelChoice::Base => gettext("Base"),
                ModelChoice::Small => gettext("Small"),
            };
            let mb = bytes.div_ceil(1024 * 1024);
            gettext("{name}, {size} MB")
                .replace("{name}", &name)
                .replace("{size}", &mb.to_string())
        })
        .collect::<Vec<_>>()
        .join("; ")
}

/// Delete downloaded ggml files and ask the worker to drop the loaded model.
/// Returns how many model files were removed. Transcripts and audio are not on disk.
pub(crate) fn delete_downloaded_models() -> usize {
    let removed = model::delete_all(&model_dir());
    FORGET_MODEL.store(true, Ordering::Release);
    removed
}

pub(crate) fn has_downloaded_model() -> bool {
    !model::installed(&model_dir()).is_empty()
}

/// `<user data>/<app id>/whisper`. Inside Flatpak that is
/// `~/.var/app/<app id>/data/<app id>/whisper/`.
pub(crate) fn model_dir() -> PathBuf {
    gtk::glib::user_data_dir()
        .join(crate::application::APP_ID)
        .join("whisper")
}

fn normalize_language(value: &str) -> &'static str {
    LANGUAGE_VALUES
        .iter()
        .copied()
        .find(|code| *code == value)
        .unwrap_or("auto")
}

fn mime_ok(mime: &str) -> bool {
    let bare = mime
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    matches!(
        bare.as_str(),
        "" | "audio/ogg"
            | "audio/opus"
            | "application/ogg"
            | "video/ogg"
            | "application/octet-stream"
    )
}

fn sender() -> Option<&'static mpsc::Sender<Job>> {
    static QUEUE: OnceLock<mpsc::Sender<Job>> = OnceLock::new();
    if let Some(tx) = QUEUE.get() {
        return Some(tx);
    }
    let (tx, rx) = mpsc::channel();
    if let Err(e) = std::thread::Builder::new()
        .name("karere-voice".into())
        .spawn(move || worker(rx))
    {
        log::error!("voice thread failed to start: {e}");
        return None;
    }
    Some(QUEUE.get_or_init(|| tx))
}

fn worker(rx: mpsc::Receiver<Job>) {
    let mut loaded: Option<engine::Loaded> = None;
    while let Ok(job) = rx.recv() {
        if FORGET_MODEL.swap(false, Ordering::AcqRel) {
            loaded = None;
        }
        let outcome =
            std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run_job(&mut loaded, &job)));
        match outcome {
            Ok(()) => {}
            Err(_) => {
                log::error!("voice transcription panicked; dropping the loaded model");
                loaded = None;
                post(Update::Failed {
                    request_id: job.request_id,
                    message_id: job.message_id,
                    browser_id: job.browser_id,
                    fail: Fail::Inference,
                });
            }
        }
    }
}

fn run_job(loaded: &mut Option<engine::Loaded>, job: &Job) {
    let phase = |phase| {
        post(Update::Phase {
            request_id: job.request_id.clone(),
            message_id: job.message_id.clone(),
            browser_id: job.browser_id,
            phase,
        });
    };
    if !model::is_ready(&job.model_dir, job.model) {
        phase("downloading");
    }
    let path = match model::ensure_model(&job.model_dir, job.model) {
        Ok(path) => path,
        Err(fail) => {
            post(Update::Failed {
                request_id: job.request_id.clone(),
                message_id: job.message_id.clone(),
                browser_id: job.browser_id,
                fail,
            });
            return;
        }
    };
    if loaded.as_ref().is_none_or(|loaded| !loaded.is_path(&path)) {
        phase("loading");
    }
    phase("transcribing");
    log::debug!(
        "voice transcribe: {} bytes, model {}, language {}",
        job.audio.len(),
        job.model.as_setting(),
        job.language
    );
    match engine::transcribe(loaded, &path, &job.audio, &job.language) {
        Ok(transcript) => post(Update::Done {
            request_id: job.request_id.clone(),
            message_id: job.message_id.clone(),
            browser_id: job.browser_id,
            text: transcript.text,
            truncated: transcript.truncated,
        }),
        Err(fail) => post(Update::Failed {
            request_id: job.request_id.clone(),
            message_id: job.message_id.clone(),
            browser_id: job.browser_id,
            fail,
        }),
    }
}

fn post(update: Update) {
    // Deliver on the GTK thread. CEF's message pump runs there, which is where
    // `execute_java_script` is called for every other host→page update.
    // `idle_add` wants `FnMut`; the payload is taken on the first (only) call.
    let mut update = Some(update);
    gtk::glib::idle_add(move || {
        if let Some(update) = update.take() {
            deliver(update);
        }
        gtk::glib::ControlFlow::Break
    });
}

fn deliver(update: Update) {
    let (browser_id, script) = match update {
        Update::Phase {
            request_id,
            message_id,
            browser_id,
            phase,
        } => (
            browser_id,
            event_script(&request_id, &message_id, phase, None, None),
        ),
        Update::Done {
            request_id,
            message_id,
            browser_id,
            mut text,
            truncated,
        } => {
            if truncated {
                if !text.is_empty() {
                    text.push('\n');
                }
                text.push_str(&gettext("Only the first 15 minutes were transcribed."));
            }
            log::debug!("voice transcript ready ({} chars)", text.chars().count());
            (
                browser_id,
                event_script(&request_id, &message_id, "done", Some(&text), None),
            )
        }
        Update::Failed {
            request_id,
            message_id,
            browser_id,
            fail,
        } => {
            log::warn!("voice transcription failed: {fail:?}");
            (
                browser_id,
                event_script(
                    &request_id,
                    &message_id,
                    "error",
                    None,
                    Some(&fail_text(fail)),
                ),
            )
        }
    };
    if !crate::window::run_js_in_browser(browser_id, &script) {
        log::debug!("voice result dropped; browser {browser_id} is gone");
    }
}

fn fail_text(fail: Fail) -> String {
    match fail {
        Fail::Disabled => gettext("Voice transcription is turned off in Preferences."),
        Fail::NotAudio => gettext("Couldn't read this voice message."),
        Fail::Decode => gettext("Couldn't read this voice message."),
        Fail::TooBig => gettext("This voice message is too large to transcribe."),
        Fail::Download => {
            gettext("Couldn't download the speech model. Check your connection and try again.")
        }
        Fail::BadModel => gettext(
            "The speech model file looks damaged. It will be downloaded again the next time you transcribe.",
        ),
        Fail::Load => gettext("Couldn't load the speech model."),
        Fail::Inference => gettext("Couldn't transcribe this voice message."),
        Fail::Empty => gettext("No speech recognized."),
    }
}

fn event_script(
    request_id: &str,
    message_id: &str,
    phase: &str,
    text: Option<&str>,
    error: Option<&str>,
) -> String {
    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct Detail<'a> {
        request_id: &'a str,
        message_id: &'a str,
        phase: &'a str,
        text: Option<&'a str>,
        error: Option<&'a str>,
    }
    let detail = serde_json::to_string(&Detail {
        request_id,
        message_id,
        phase,
        text,
        error,
    })
    .unwrap_or_else(|_| "{}".to_string());
    format!("window.dispatchEvent(new CustomEvent('karere:voice-transcript',{{detail:{detail}}}))")
}

/// Used by the window when a preference changes. One shot is enough; each
/// window pushes into its own browsers.
pub(crate) fn broadcast_config() {
    let Some(app) = gtk::gio::Application::default() else {
        return;
    };
    let Ok(app) = app.downcast::<gtk::Application>() else {
        return;
    };
    let script = config_script_from_settings();
    for win in app.windows() {
        if let Ok(win) = win.downcast::<crate::window::KarereWindow>() {
            win.run_voice_script(&script);
        }
    }
}

/// Test seam: the page script is pure JSON plus a fixed call.
#[cfg(test)]
mod tests {
    use super::*;

    fn strings(enabled: bool, label: &str) -> VoiceStrings {
        VoiceStrings {
            enabled,
            label: label.into(),
            working: "working".into(),
            downloading: "downloading".into(),
            loading: "loading".into(),
            not_found: "not found".into(),
            view_once: "view once".into(),
            not_voice: "not voice".into(),
            no_audio: "no audio".into(),
            too_big: "too big".into(),
            max_bytes: 8,
        }
    }

    #[test]
    fn config_script_is_json_and_escapes() {
        let script = config_script(&strings(false, "Say \"hola\"\n"));
        assert!(script.starts_with("window.__karereVoice="));
        assert!(script.contains("karere:voice-config"));
        let json = script
            .split_once('=')
            .unwrap()
            .1
            .split_once(";window")
            .unwrap()
            .0;
        let value: serde_json::Value = serde_json::from_str(json).unwrap();
        assert_eq!(value["enabled"], false);
        assert_eq!(value["label"], "Say \"hola\"\n");
        assert_eq!(value["maxBytes"], 8);
    }

    #[test]
    fn event_script_carries_the_transcript_as_json() {
        let script = event_script("r1", "m1", "done", Some("hola </script>"), None);
        assert!(script.contains("karere:voice-transcript"));
        // The transcript is a JSON string, so a `<` in the speech stays quoted.
        let start = script.find("detail:").unwrap() + "detail:".len();
        let end = script.rfind("}))").unwrap();
        let value: serde_json::Value = serde_json::from_str(&script[start..end]).unwrap();
        assert_eq!(value["requestId"], "r1");
        assert_eq!(value["text"], "hola </script>");
        assert!(value["error"].is_null());
    }

    #[test]
    fn language_and_mime_filters() {
        assert_eq!(normalize_language("es"), "es");
        assert_eq!(normalize_language("en-US"), "auto");
        assert_eq!(normalize_language(""), "auto");
        assert!(mime_ok("audio/ogg; codecs=opus"));
        assert!(mime_ok(""));
        assert!(!mime_ok("audio/mpeg"));
        assert!(!mime_ok("text/html"));
    }
}
