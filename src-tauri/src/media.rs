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
    let duration = tl.EndTime()?.Duration as f64 / 1e7;
    let mut position = tl.Position()?.Duration as f64 / 1e7;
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
