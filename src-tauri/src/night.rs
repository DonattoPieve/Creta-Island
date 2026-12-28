// Luz noturna do Windows: liga/desliga e muda a intensidade.
// Não há API oficial; o crate sem-reg lê e grava o valor binário do registro que o próprio Windows usa.
use serde::Serialize;

#[derive(Serialize)]
pub struct Night {
    on: bool,
    strength: f32, // 0 a 1, igual ao controle "Intensidade" das Configurações
}

/// Sem o valor no registro (nunca usada) dá erro, e a interface pede para ligar nas Configurações.
#[cfg(windows)]
fn load() -> Result<sem_reg::cloud_store::night_light::NightLight, String> {
    use sem_reg::cloud_store::night_light::{NightLight, NightLightBytes};
    let bytes = NightLightBytes::from_reg().map_err(|e| e.to_string())?;
    NightLight::from_bytes_lenient(bytes).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn night_get() -> Result<Night, String> {
    #[cfg(windows)]
    {
        let n = load()?;
        Ok(Night { on: n.active(), strength: n.warmth().unwrap_or(sem_reg::cloud_store::night_light::NightLight::DEFAULT_WARMTH) })
    }
    #[cfg(not(windows))]
    Ok(Night { on: false, strength: 0.5 })
}

// (async): a espera da pré-visualização não pode segurar a thread da janela.
#[tauri::command(async)]
pub fn night_set(on: Option<bool>, strength: Option<f32>) -> Result<(), String> {
    #[cfg(windows)]
    {
        use sem_reg::{cloud_store::night_light::NightLight, data_conversion::Strictness};
        // Uma chamada por vez: ligar/desligar durante a pré-visualização pode travar o recurso do Windows.
        static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let mut n = load()?;
        // Pré-visualização presa (a Creta fechou no meio da espera): sem desligar, todo liga/desliga daria erro.
        if n.night_preview_active() {
            n.set_night_preview_active(false);
            n.write_to_reg().map_err(|e| e.to_string())?;
            std::thread::sleep(NightLight::REASONABLE_INIT_DELAY);
            n = load()?;
        }
        if let Some(on) = on {
            n.set_active(on);
        }
        if let Some(s) = strength {
            n.set_warmth(Some(s.clamp(0.0, 1.0)));
        }
        let preview = strength.is_some() && n.active();
        n.write_to_reg().map_err(|e| e.to_string())?;
        // Após o login, o Windows ignora mudança só de intensidade até a pré-visualização ligar uma vez.
        // true: espera também depois de desligar, para um clique logo em seguida não ser ignorado.
        if preview {
            NightLight::init_with_strictness(NightLight::REASONABLE_INIT_DELAY, true, Strictness::Lenient).map_err(|e| e.to_string())?;
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = (on, strength);
        Ok(())
    }
}

// Muda a luz noturna de verdade e devolve o original (mesmo comando de teste do audio.rs).
#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::{thread::sleep, time::Duration};

    /// A intensidade pode nem existir no registro (None): por isso restaura pelo crate, não por night_set.
    struct Restore(bool, Option<u16>);
    impl Drop for Restore {
        fn drop(&mut self) {
            let mut n = load().unwrap();
            if n.night_preview_active() {
                n.set_night_preview_active(false); // ligada, ela impede restaurar o liga/desliga
                println!("desligar pré-visualização: {:?}", n.write_to_reg().map_err(|e| e.to_string()));
                sleep(Duration::from_secs(1));
                n = load().unwrap();
            }
            n.set_active(self.0);
            n.set_night_color_temp(self.1);
            println!("restaurar: {:?}", n.write_to_reg().map_err(|e| e.to_string()));
        }
    }

    fn show(label: &str) -> (bool, Option<u16>) {
        let (g, n) = (night_get().unwrap(), load().unwrap());
        println!("{label}: on={} strength={:.3} kelvin={:?}", g.on, g.strength, n.night_color_temp());
        (g.on, n.night_color_temp())
    }

    #[test]
    #[ignore = "muda a cor da tela por alguns segundos"]
    fn toggles_and_changes_strength() {
        let before = show("antes");
        {
            let _restore = Restore(before.0, before.1);
            night_set(Some(!before.0), None).unwrap();
            sleep(Duration::from_secs(3)); // tempo para o Windows aplicar (ou desfazer)
            assert_eq!(show("on trocado").0, !before.0);
            night_set(Some(true), None).unwrap(); // a intensidade só aparece na tela com a luz ligada
            sleep(Duration::from_secs(3));
            for s in [0.8, 0.2] {
                night_set(None, Some(s)).unwrap();
                sleep(Duration::from_secs(3));
                assert!(show("strength trocada").0);
                assert!(!load().unwrap().night_preview_active());
                assert!((night_get().unwrap().strength - s).abs() < 0.01);
            }
            // Pré-visualização presa ligada: desligar a luz tem que funcionar mesmo assim.
            let mut n = load().unwrap();
            n.set_night_preview_active(true);
            n.write_to_reg().unwrap();
            sleep(Duration::from_secs(1));
            assert!(load().unwrap().night_preview_active());
            night_set(Some(false), None).unwrap();
            sleep(Duration::from_secs(3));
            assert!(!show("pré-visualização presa").0);
            assert!(!load().unwrap().night_preview_active());
        }
        sleep(Duration::from_secs(3));
        assert_eq!(show("restaurado"), before);
    }
}
