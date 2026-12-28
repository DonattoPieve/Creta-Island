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

#[tauri::command]
pub fn night_set(on: Option<bool>, strength: Option<f32>) -> Result<(), String> {
    #[cfg(windows)]
    {
        let mut n = load()?;
        if let Some(on) = on {
            n.set_active(on);
        }
        if let Some(s) = strength {
            n.set_warmth(Some(s.clamp(0.0, 1.0)));
        }
        n.write_to_reg().map_err(|e| e.to_string())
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
            for s in [0.8, 0.2] {
                night_set(None, Some(s)).unwrap();
                sleep(Duration::from_secs(3));
                show("strength trocada");
                assert!((night_get().unwrap().strength - s).abs() < 0.01);
            }
        }
        sleep(Duration::from_secs(3));
        assert_eq!(show("restaurado"), before);
    }
}
