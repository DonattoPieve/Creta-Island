// Música: lê a sessão de mídia do Windows (Spotify, YouTube no navegador, etc.) a cada segundo.
use serde::Serialize;
use tauri::AppHandle;

#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Media {
    title: String,
    artist: String,
    cover: Option<String>,
    position: f64,
    duration: f64,
    playing: bool,
}

#[tauri::command]
pub fn media_control(action: String) {
    #[cfg(windows)]
    std::thread::spawn(move || {
        use windows::Media::Control::GlobalSystemMediaTransportControlsSessionManager as Manager;
        let _ = (|| -> windows::core::Result<()> {
            let s = Manager::RequestAsync()?.get()?.GetCurrentSession()?;
            match action.as_str() {
                "toggle" => s.TryTogglePlayPauseAsync()?.get().map(|_| ())?,
                "next" => s.TrySkipNextAsync()?.get().map(|_| ())?,
                "prev" => s.TrySkipPreviousAsync()?.get().map(|_| ())?,
                _ => {}
            }
            Ok(())
        })();
    });
    #[cfg(not(windows))]
    let _ = action;
}

/// Pula para `secs` segundos da música (clique na barra de progresso).
#[tauri::command]
pub fn media_seek(secs: f64) {
    #[cfg(windows)]
    std::thread::spawn(move || {
        use windows::Media::Control::GlobalSystemMediaTransportControlsSessionManager as Manager;
        let _ = (|| -> windows::core::Result<()> {
            let s = Manager::RequestAsync()?.get()?.GetCurrentSession()?;
            let start = s.GetTimelineProperties()?.StartTime()?.Duration; // em unidades de 100 ns
            s.TryChangePlaybackPositionAsync(start + (secs.max(0.0) * 1e7) as i64)?.get()?;
            Ok(())
        })();
    });
    #[cfg(not(windows))]
    let _ = secs;
}

#[cfg(not(windows))]
pub fn start(_app: AppHandle) {}

#[cfg(windows)]
pub fn start(app: AppHandle) {
    use std::time::Duration;
    use tauri::Emitter;
    use windows::Media::Control::GlobalSystemMediaTransportControlsSessionManager as Manager;

    std::thread::spawn(move || {
        let mgr = loop {
            match Manager::RequestAsync().and_then(|op| op.get()) {
                Ok(m) => break m,
                Err(_) => std::thread::sleep(Duration::from_secs(5)),
            }
        };
        let (mut key, mut cover) = (String::new(), None);
        loop {
            let now = read(&mgr, &mut key, &mut cover).ok().flatten();
            let _ = app.emit("media", now);
            std::thread::sleep(Duration::from_secs(1));
        }
    });
}

#[cfg(windows)]
fn read(
    mgr: &windows::Media::Control::GlobalSystemMediaTransportControlsSessionManager,
    key: &mut String,
    cover: &mut Option<String>,
) -> windows::core::Result<Option<Media>> {
    use windows::Media::Control::GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status;

    let Ok(s) = mgr.GetCurrentSession() else { return Ok(None) };
    let props = s.TryGetMediaPropertiesAsync()?.get()?;
    let title = props.Title()?.to_string();
    if title.is_empty() {
        return Ok(None);
    }
    let artist = props.Artist()?.to_string();

    let tl = s.GetTimelineProperties()?;
    let start = tl.StartTime()?.Duration; // o media_seek soma este início de volta
    let duration = (tl.EndTime()?.Duration - start).max(0) as f64 / 1e7;
    let mut position = (tl.Position()?.Duration - start).max(0) as f64 / 1e7;
    let playing = s.GetPlaybackInfo()?.PlaybackStatus()? == Status::Playing;

    // O Windows só atualiza a posição em eventos; soma o tempo desde a última atualização.
    let updated = tl.LastUpdatedTime()?.UniversalTime;
    if playing && updated > 0 {
        let unix = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
        let now = unix.as_nanos() as i64 / 100 + 116_444_736_000_000_000; // FILETIME
        position += (now - updated).max(0) as f64 / 1e7;
    }
    if duration > 0.0 {
        position = position.min(duration);
    }

    let k = format!("{artist}|{title}");
    if *key != k {
        *key = k;
        *cover = thumbnail(&props).ok();
    }
    Ok(Some(Media { title, artist, cover: cover.clone(), position, duration, playing }))
}

#[cfg(windows)]
fn thumbnail(
    props: &windows::Media::Control::GlobalSystemMediaTransportControlsSessionMediaProperties,
) -> windows::core::Result<String> {
    use base64::Engine;
    use windows::core::Interface;
    use windows_future::IAsyncOperation;
    use windows::Storage::Streams::DataReader;

    let stream = props.Thumbnail()?.OpenReadAsync()?.get()?;
    let size = stream.Size()? as u32;
    let reader = DataReader::CreateDataReader(&stream)?;
    reader.LoadAsync(size)?.cast::<IAsyncOperation<u32>>()?.get()?;
    let mut buf = vec![0u8; size as usize];
    reader.ReadBytes(&mut buf)?;
    let mime = stream.ContentType().map(|m| m.to_string()).unwrap_or_else(|_| "image/png".into());
    Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(buf)))
}

// Pula 10 s na sessão atual e volta (mesmo comando de teste do audio.rs). Sem sessão de mídia, só avisa.
#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::{thread::sleep, time::Duration};
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSessionManager as Manager, GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
    };

    #[test]
    #[ignore = "mexe na música aberta"]
    fn seeks_and_returns() {
        let mgr = Manager::RequestAsync().unwrap().get().unwrap();
        let now = || read(&mgr, &mut String::new(), &mut None).ok().flatten().map(|m| (m.position, m.duration, m.playing));
        let Some((pos, dur, playing)) = now().filter(|m| !m.2 && m.1 > 20.0) else {
            println!("NÃO TESTADO: precisa de uma música pausada");
            return;
        };
        println!("antes: pos={pos:.3} dur={dur:.3} tocando={playing}");
        let to = if pos + 10.0 < dur { pos + 10.0 } else { pos - 10.0 };
        media_seek(to);
        sleep(Duration::from_secs(2));
        let after = now();
        media_seek(pos); // volta antes de qualquer asserção
        sleep(Duration::from_secs(2));
        let end = now();
        println!("pedido: {to:.3}\ndepois: {after:?}\nrestaurado: {end:?}");
        if end.is_some_and(|m| m.2) {
            let s = mgr.GetCurrentSession().unwrap();
            let _ = s.TryPauseAsync().and_then(|op| op.get());
            println!("começou a tocar; pausei: {:?}", s.GetPlaybackInfo().and_then(|i| i.PlaybackStatus()).map(|p| p == Status::Paused));
        }
        assert!((after.unwrap().0 - to).abs() < 1.5);
        assert!((end.unwrap().0 - pos).abs() < 1.5);
    }
}
