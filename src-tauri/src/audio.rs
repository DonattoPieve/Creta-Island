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
    use windows::core::PWSTR;
    use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
    use windows::Win32::Media::Audio::{eConsole, EDataFlow, IMMDeviceEnumerator, MMDeviceEnumerator, DEVICE_STATE_ACTIVE};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED, STGM_READ};

    /// O COM precisa de uma thread própria (a principal já é do WebView).
    pub fn com<T: Send + 'static>(f: impl FnOnce() -> windows::core::Result<T> + Send + 'static) -> Result<T, String> {
        std::thread::spawn(move || unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED).ok().map_err(|e| e.message())?;
            let r = f().map_err(|e| e.message()); // o erro pode guardar um objeto COM: solta antes de encerrar
            CoUninitialize();
            r
        })
        .join()
        .map_err(|_| "falhou".to_string())?
    }

    /// Copia o texto e libera a memória: quem chama GetId é o dono dela.
    unsafe fn take(p: PWSTR) -> String {
        unsafe {
            let s = p.to_string().unwrap_or_default();
            CoTaskMemFree(Some(p.0 as _));
            s
        }
    }

    pub fn list(flow: EDataFlow) -> windows::core::Result<Vec<Dev>> {
        unsafe {
            let en: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let def = en
                .GetDefaultAudioEndpoint(flow, eConsole)
                .and_then(|d| d.GetId())
                .map(|p| take(p))
                .unwrap_or_default();
            let col = en.EnumAudioEndpoints(flow, DEVICE_STATE_ACTIVE)?;
            let mut v = Vec::new();
            for i in 0..col.GetCount()? {
                let d = col.Item(i)?;
                let id = take(d.GetId()?);
                let name = d.OpenPropertyStore(STGM_READ)?.GetValue(&PKEY_Device_FriendlyName)?;
                v.push(Dev { default: id == def, id, name: name.to_string() }); // to_string confere o tipo do PROPVARIANT
            }
            Ok(v)
        }
    }
}

#[tauri::command(async)] // fora da thread principal: o COM pode demorar
pub fn audio_devices() -> Result<Devices, String> {
    #[cfg(windows)]
    {
        use windows::Win32::Media::Audio::{eCapture, eRender};
        win::com(|| Ok(Devices { output: win::list(eRender)?, input: win::list(eCapture)? }))
    }
    #[cfg(not(windows))]
    Ok(Devices { output: vec![], input: vec![] })
}

#[tauri::command(async)] // fora da thread principal: o COM pode demorar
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

// Troca o aparelho de verdade e devolve o original: cargo test --lib -- --ignored --nocapture --test-threads=1
#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use com_policy_config::{IPolicyConfig, PolicyConfigClient};
    use windows::core::HSTRING;
    use windows::Win32::Media::Audio::*;
    use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};

    const ROLES: [ERole; 3] = [eConsole, eMultimedia, eCommunications];

    fn defaults(flow: EDataFlow) -> Vec<String> {
        win::com(move || unsafe {
            let en: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            ROLES.iter().map(|r| Ok(en.GetDefaultAudioEndpoint(flow, *r)?.GetId()?.to_string()?)).collect()
        })
        .unwrap()
    }

    /// Devolve cada papel ao aparelho original, mesmo se uma asserção falhar.
    struct Restore(Vec<String>);
    impl Drop for Restore {
        fn drop(&mut self) {
            let ids = self.0.clone();
            let r = win::com(move || unsafe {
                let pc: IPolicyConfig = CoCreateInstance(&PolicyConfigClient, None, CLSCTX_ALL)?;
                for (id, role) in ids.iter().zip(ROLES) {
                    pc.SetDefaultEndpoint(&HSTRING::from(id), role)?;
                }
                Ok(())
            });
            println!("  restaurar: {r:?}");
        }
    }

    fn swap(label: &str, flow: EDataFlow, pick: fn(Devices) -> Vec<Dev>) {
        let t = std::time::Instant::now();
        let list = pick(audio_devices().unwrap());
        println!("{label}: audio_devices levou {:?}", t.elapsed());
        for d in &list {
            println!("  {} {} [{}]", if d.default { "*" } else { " " }, d.name, d.id);
        }
        let Some(other) = list.iter().find(|d| !d.default).filter(|_| list.iter().any(|d| d.default)) else {
            println!("  NÃO TESTADO: precisa de um padrão e de outro aparelho ativo");
            return;
        };
        let before = defaults(flow);
        println!("  antes (console, multimídia, comunicações): {before:?}");
        {
            let _restore = Restore(before.clone());
            let t = std::time::Instant::now();
            audio_set(other.id.clone()).unwrap();
            println!("  audio_set levou {:?}", t.elapsed());
            let now = defaults(flow);
            println!("  depois: {now:?}");
            assert!(now.iter().all(|id| *id == other.id));
            assert!(pick(audio_devices().unwrap()).iter().any(|d| d.default && d.id == other.id));
        }
        let end = defaults(flow);
        println!("  restaurado: {end:?}");
        assert_eq!(end, before);
    }

    #[test]
    #[ignore = "troca o som do PC por um instante"]
    fn swaps_output_and_input() {
        swap("saída", eRender, |d| d.output);
        swap("entrada", eCapture, |d| d.input);
    }
}
