//! whisper.cpp inference. The context stays on the voice thread and is reused
//! until the model file changes. GPU backends are not compiled in.

use std::path::Path;

use super::Fail;
use super::audio::{self, AudioError};

/// Longest note we will run through the model. WhatsApp voice notes are
/// shorter than this; anything beyond it is transcribed only in part.
pub(crate) const MAX_SECONDS: u32 = 15 * 60;

pub(crate) struct Transcript {
    pub text: String,
    /// The note was longer than [`MAX_SECONDS`] and the rest was not decoded.
    pub truncated: bool,
}

pub(crate) struct Loaded {
    path: std::path::PathBuf,
    ctx: whisper_rs::WhisperContext,
}

impl Loaded {
    pub(crate) fn is_path(&self, path: &Path) -> bool {
        self.path == path
    }
}

/// Decode `ogg_opus` and run `model_path` over it.
///
/// `language` is a whisper language code, or `"auto"` to detect it. Detection
/// and an explicit language both use the multilingual ggml weights, so Spanish
/// is covered either way. Translation to English is off.
pub(crate) fn transcribe(
    loaded: &mut Option<Loaded>,
    model_path: &Path,
    ogg_opus: &[u8],
    language: &str,
) -> Result<Transcript, Fail> {
    let max_samples = audio::SAMPLE_RATE as usize * MAX_SECONDS as usize;
    let pcm = audio::ogg_opus_to_pcm(ogg_opus, max_samples).map_err(map_audio)?;
    let truncated = pcm.truncated;
    let mut samples = pcm.samples;
    // whisper.cpp misbehaves on a few milliseconds of audio. Pad a short note
    // out to one second of trailing silence.
    let min_samples = audio::SAMPLE_RATE as usize;
    if samples.len() < min_samples {
        samples.resize(min_samples, 0.0);
    }

    if loaded
        .as_ref()
        .is_none_or(|loaded| loaded.path != model_path)
    {
        let ctx = whisper_rs::WhisperContext::new_with_params(
            model_path,
            whisper_rs::WhisperContextParameters::default(),
        )
        .map_err(|e| {
            log::warn!("voice model load failed: {e}");
            Fail::Load
        })?;
        *loaded = Some(Loaded {
            path: model_path.to_path_buf(),
            ctx,
        });
    }
    let ctx = &loaded.as_ref().expect("model just loaded").ctx;
    let mut state = ctx.create_state().map_err(|e| {
        log::warn!("voice state failed: {e}");
        Fail::Load
    })?;

    let mut params =
        whisper_rs::FullParams::new(whisper_rs::SamplingStrategy::Greedy { best_of: 1 });
    let threads = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(2)
        .clamp(1, 4);
    params.set_n_threads(threads as i32);
    params.set_translate(false);
    params.set_print_special(false);
    params.set_print_progress(false);
    params.set_print_realtime(false);
    params.set_print_timestamps(false);
    params.set_suppress_blank(true);
    params.set_single_segment(false);
    if language == "auto" || language.is_empty() {
        params.set_language(None);
        params.set_detect_language(true);
    } else {
        params.set_language(Some(language));
        params.set_detect_language(false);
    }

    state.full(params, &samples).map_err(|e| {
        log::warn!("voice inference failed: {e}");
        Fail::Inference
    })?;

    let mut text = String::new();
    let n = state.full_n_segments();
    for i in 0..n {
        let Some(segment) = state.get_segment(i) else {
            continue;
        };
        match segment.to_str() {
            Ok(segment) => text.push_str(segment),
            Err(e) => {
                log::debug!("voice segment {i} was not utf-8 ({e}); using a lossy read");
                match segment.to_str_lossy() {
                    Ok(segment) => text.push_str(&segment),
                    Err(e) => {
                        log::warn!("voice segment {i} failed: {e}");
                        return Err(Fail::Inference);
                    }
                }
            }
        }
    }
    let text = text.trim().to_string();
    if text.is_empty() {
        return Err(Fail::Empty);
    }
    Ok(Transcript { text, truncated })
}

fn map_audio(err: AudioError) -> Fail {
    match err {
        AudioError::NotOgg | AudioError::NotOpus | AudioError::BadHeader => Fail::NotAudio,
        AudioError::Decode(_) | AudioError::Empty => Fail::Decode,
    }
}
