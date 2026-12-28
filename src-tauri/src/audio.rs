// Saída e entrada de áudio: lista os aparelhos ativos e troca o padrão do Windows
// (IPolicyConfig, a mesma interface que o EarTrumpet e o SoundSwitch usam).
use serde::Serialize;

#[derive(Serialize)]
pub struct Dev {
    id: String,
    name: String,
    default: bool,
}

#[derive(Serialize)]
pub struct Devices {
    output: Vec<Dev>,
    input: Vec<Dev>,
}

#[cfg(windows)]
mod win {
    use super::Dev;
    use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
    use windows::Win32::Media::Audio::{eConsole, EDataFlow, IMMDeviceEnumerator, MMDeviceEnumerator, DEVICE_STATE_ACTIVE};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED, STGM_READ};

    /// O COM precisa de uma thread própria (a principal já é do WebView).
    pub fn com<T: Send + 'static>(f: impl FnOnce() -> windows::core::Result<T> + Send + 'static) -> Result<T, String> {
        std::thread::spawn(move || unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            f()
        })
        .join()
        .map_err(|_| "falhou".to_string())?
        .map_err(|e| e.message())
    }

    pub fn list(flow: EDataFlow) -> windows::core::Result<Vec<Dev>> {
        unsafe {
            let en: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let def = en
                .GetDefaultAudioEndpoint(flow, eConsole)
                .and_then(|d| d.GetId())
                .map(|p| p.to_string().unwrap_or_default())
                .unwrap_or_default();
            let col = en.EnumAudioEndpoints(flow, DEVICE_STATE_ACTIVE)?;
            let mut v = Vec::new();
            for i in 0..col.GetCount()? {
                let d = col.Item(i)?;
                let id = d.GetId()?.to_string().unwrap_or_default();
                let name = d.OpenPropertyStore(STGM_READ)?.GetValue(&PKEY_Device_FriendlyName)?;
                let name = name.Anonymous.Anonymous.Anonymous.pwszVal.to_string().unwrap_or_default();
                v.push(Dev { default: id == def, id, name });
            }
            Ok(v)
        }
    }
}

#[tauri::command]
pub fn audio_devices() -> Result<Devices, String> {
    #[cfg(windows)]
    {
        use windows::Win32::Media::Audio::{eCapture, eRender};
        win::com(|| Ok(Devices { output: win::list(eRender)?, input: win::list(eCapture)? }))
    }
    #[cfg(not(windows))]
    Ok(Devices { output: vec![], input: vec![] })
}

#[tauri::command]
pub fn audio_set(id: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        use com_policy_config::{IPolicyConfig, PolicyConfigClient};
        use windows::core::PCWSTR;
        use windows::Win32::Media::Audio::{eCommunications, eConsole, eMultimedia};
        use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};
        win::com(move || unsafe {
            let wide: Vec<u16> = id.encode_utf16().chain([0]).collect();
            let pc: IPolicyConfig = CoCreateInstance(&PolicyConfigClient, None, CLSCTX_ALL)?;
            for role in [eConsole, eMultimedia, eCommunications] {
                pc.SetDefaultEndpoint(PCWSTR(wide.as_ptr()), role)?;
            }
            Ok(())
        })
    }
    #[cfg(not(windows))]
    {
        let _ = id;
        Ok(())
    }
}
