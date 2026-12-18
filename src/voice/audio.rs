//! Ogg/Opus voice-note bytes to 16 kHz mono PCM for whisper.cpp.
//!
//! WhatsApp voice notes are Opus inside an Ogg container. libopus can decode
//! straight to 16 kHz, which is the rate whisper.cpp expects, so no separate
//! resampler is required.

use std::io::Cursor;

/// PCM rate whisper.cpp consumes.
pub(crate) const SAMPLE_RATE: u32 = 16_000;

#[derive(Debug, PartialEq)]
pub(crate) enum AudioError {
    /// Not an Ogg bitstream.
    NotOgg,
    /// Ogg, but not an Opus audio stream.
    NotOpus,
    /// Opus header the decoder cannot use (channel count, truncated head).
    BadHeader,
    /// A packet libopus rejected.
    Decode(String),
    /// The container had no audio packets.
    Empty,
}

/// Decoded audio, possibly cut off at `max_samples`.
#[derive(Debug, PartialEq)]
pub(crate) struct Pcm {
    pub samples: Vec<f32>,
    /// `true` when decoding stopped because `max_samples` was reached.
    pub truncated: bool,
}

/// Decode an Ogg/Opus blob to 16 kHz mono `f32` samples in `-1.0..=1.0`.
///
/// `max_samples` caps the result so a huge attachment cannot allocate without
/// bound. Extra audio is discarded and reported as [`Pcm::truncated`].
pub(crate) fn ogg_opus_to_pcm(bytes: &[u8], max_samples: usize) -> Result<Pcm, AudioError> {
    if max_samples == 0 {
        return Err(AudioError::Empty);
    }
    let mut reader = ogg::reading::PacketReader::new(Cursor::new(bytes));
    let mut decoder: Option<opus::Decoder> = None;
    let mut channels: usize = 1;
    let mut skip = 0usize;
    let mut samples = Vec::new();
    let mut truncated = false;
    let mut saw_head = false;

    loop {
        let packet = reader.read_packet().map_err(|_| AudioError::NotOgg)?;
        let Some(packet) = packet else { break };
        let data = packet.data.as_slice();
        if data.starts_with(b"OpusHead") {
            let head = parse_head(data)?;
            channels = head.channels;
            // Opus pre-skip is in 48 kHz samples. Scale it to the 16 kHz output.
            skip = head.pre_skip * (SAMPLE_RATE as usize) / 48_000;
            let ch = if channels == 1 {
                opus::Channels::Mono
            } else {
                opus::Channels::Stereo
            };
            decoder = Some(
                opus::Decoder::new(SAMPLE_RATE, ch)
                    .map_err(|e| AudioError::Decode(e.to_string()))?,
            );
            saw_head = true;
            continue;
        }
        if data.starts_with(b"OpusTags") {
            continue;
        }
        let Some(dec) = decoder.as_mut() else {
            return Err(AudioError::NotOpus);
        };
        // 120 ms is the longest Opus frame. At 16 kHz that is 1920 samples
        // per channel; the buffer is interleaved.
        let mut buf = vec![0f32; 1920 * channels];
        let frames = dec
            .decode_float(data, &mut buf, false)
            .map_err(|e| AudioError::Decode(e.to_string()))?;
        if channels == 1 {
            push_mono(
                &mut samples,
                &buf[..frames],
                &mut skip,
                max_samples,
                &mut truncated,
            );
        } else {
            push_stereo(
                &mut samples,
                &buf[..frames * 2],
                &mut skip,
                max_samples,
                &mut truncated,
            );
        }
        if truncated {
            break;
        }
    }

    if !saw_head {
        return Err(AudioError::NotOpus);
    }
    if samples.is_empty() {
        return Err(AudioError::Empty);
    }
    for sample in &mut samples {
        if !sample.is_finite() {
            *sample = 0.0;
        } else {
            *sample = sample.clamp(-1.0, 1.0);
        }
    }
    Ok(Pcm { samples, truncated })
}

struct Head {
    channels: usize,
    pre_skip: usize,
}

fn parse_head(data: &[u8]) -> Result<Head, AudioError> {
    // OpusHead (8) + version, channels, pre-skip, rate, gain, mapping.
    if data.len() < 19 || &data[..8] != b"OpusHead" {
        return Err(AudioError::BadHeader);
    }
    let version = data[8];
    let channels = data[9] as usize;
    if version != 1 || (channels != 1 && channels != 2) {
        return Err(AudioError::BadHeader);
    }
    let pre_skip = u16::from_le_bytes([data[10], data[11]]) as usize;
    Ok(Head { channels, pre_skip })
}

fn push_mono(
    out: &mut Vec<f32>,
    frames: &[f32],
    skip: &mut usize,
    max_samples: usize,
    truncated: &mut bool,
) {
    for &sample in frames {
        if *skip > 0 {
            *skip -= 1;
            continue;
        }
        if out.len() >= max_samples {
            *truncated = true;
            return;
        }
        out.push(sample);
    }
}

fn push_stereo(
    out: &mut Vec<f32>,
    interleaved: &[f32],
    skip: &mut usize,
    max_samples: usize,
    truncated: &mut bool,
) {
    for pair in interleaved.chunks_exact(2) {
        if *skip > 0 {
            *skip -= 1;
            continue;
        }
        if out.len() >= max_samples {
            *truncated = true;
            return;
        }
        out.push(0.5 * (pair[0] + pair[1]));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write_packets(packets: &[Vec<u8>]) -> Vec<u8> {
        let mut cursor = Cursor::new(Vec::new());
        {
            let mut writer = ogg::writing::PacketWriter::new(&mut cursor);
            let mut granule = 0u64;
            for (i, data) in packets.iter().enumerate() {
                let last = i + 1 == packets.len();
                // 20 ms frames are 960 samples at the Opus 48 kHz granule clock.
                if i >= 2 {
                    granule = granule.saturating_add(960);
                }
                let end = if last {
                    ogg::writing::PacketWriteEndInfo::EndStream
                } else {
                    ogg::writing::PacketWriteEndInfo::EndPage
                };
                writer
                    .write_packet(data.clone().into_boxed_slice(), 0x4B61_7265, end, granule)
                    .expect("ogg write");
            }
        }
        cursor.into_inner()
    }

    fn opus_head(channels: u8, pre_skip: u16) -> Vec<u8> {
        let mut head = b"OpusHead".to_vec();
        head.push(1);
        head.push(channels);
        head.extend_from_slice(&pre_skip.to_le_bytes());
        head.extend_from_slice(&16_000u32.to_le_bytes());
        head.extend_from_slice(&0u16.to_le_bytes());
        head.push(0);
        head
    }

    fn opus_tags() -> Vec<u8> {
        let vendor = b"karere-test";
        let mut tags = b"OpusTags".to_vec();
        tags.extend_from_slice(&(vendor.len() as u32).to_le_bytes());
        tags.extend_from_slice(vendor);
        tags.extend_from_slice(&0u32.to_le_bytes());
        tags
    }

    /// One second of a 440 Hz tone, encoded as 20 ms Opus frames.
    fn tone_ogg() -> Vec<u8> {
        let mut encoder =
            opus::Encoder::new(16_000, opus::Channels::Mono, opus::Application::Audio)
                .expect("encoder");
        let mut packets = vec![opus_head(1, 0), opus_tags()];
        let frame = 320usize;
        let mut pcm = vec![0i16; frame];
        let mut scratch = [0u8; 4000];
        for n in 0..50 {
            for (i, sample) in pcm.iter_mut().enumerate() {
                let t = (n * frame + i) as f32 / 16_000.0;
                *sample = ((t * 440.0 * std::f32::consts::TAU).sin() * 12_000.0) as i16;
            }
            let len = encoder.encode(&pcm, &mut scratch).expect("encode");
            packets.push(scratch[..len].to_vec());
        }
        write_packets(&packets)
    }

    #[test]
    fn roundtrip_tone_has_energy_at_16k() {
        let pcm = ogg_opus_to_pcm(&tone_ogg(), 16_000 * 5).expect("decode");
        assert!(!pcm.truncated);
        assert!(
            pcm.samples.len() > 8_000,
            "got {} samples",
            pcm.samples.len()
        );
        let energy: f32 = pcm.samples.iter().map(|s| s * s).sum();
        assert!(energy > 10.0, "energy {energy}");
        assert!(
            pcm.samples
                .iter()
                .all(|s| s.is_finite() && (-1.0..=1.0).contains(s))
        );
    }

    #[test]
    fn rejects_garbage_and_bad_headers() {
        assert!(matches!(
            ogg_opus_to_pcm(b"not ogg", 1000),
            Err(AudioError::NotOgg)
        ));
        let bad = write_packets(&[opus_head(9, 0)]);
        assert!(matches!(
            ogg_opus_to_pcm(&bad, 1000),
            Err(AudioError::BadHeader)
        ));
    }

    #[test]
    fn honors_the_sample_cap() {
        let pcm = ogg_opus_to_pcm(&tone_ogg(), 1000).expect("decode");
        assert!(pcm.truncated);
        assert_eq!(pcm.samples.len(), 1000);
    }
}
