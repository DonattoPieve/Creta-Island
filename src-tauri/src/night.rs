// Luz noturna do Windows: liga/desliga e muda a intensidade.
// Não há API oficial; o crate sem-reg lê e grava o valor binário do registro que o próprio Windows usa.
use serde::Serialize;

#[derive(Serialize)]
pub struct Night {
    on: bool,
    strength: f32, // 0 a 1, igual ao controle "Intensidade" das Configurações
}

#[tauri::command]
pub fn night_get() -> Result<Night, String> {
    #[cfg(windows)]
    {
        let n = sem_reg::cloud_store::night_light::NightLight::from_reg_lenient().map_err(|e| e.to_string())?;
        Ok(Night { on: n.active(), strength: n.warmth().unwrap_or(0.5) })
    }
    #[cfg(not(windows))]
    Ok(Night { on: false, strength: 0.5 })
}

#[tauri::command]
pub fn night_set(on: Option<bool>, strength: Option<f32>) -> Result<(), String> {
    #[cfg(windows)]
    {
        let mut n = sem_reg::cloud_store::night_light::NightLight::from_reg_lenient().map_err(|e| e.to_string())?;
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
