//! Keep the public integer window rectangle. At fractional DPI two different
//! physical rectangles can round to the same logical one.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub(super) struct PixelBounds {
    pub scale: f64,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

impl PixelBounds {
    pub fn from_logical([x, y, width, height]: [f64; 4], scale: f64) -> Self {
        // When an older session only knows the integer size, resolve an
        // exact half pixel towards the smaller extent. At 150%, 1201 DIPs
        // describes both a fresh 1801 px window and one enlarged to 1802.
        let extent = |length: f64| (length * scale - 0.5).ceil() as u32;
        Self {
            scale,
            x: (x * scale).round() as i32,
            y: (y * scale).round() as i32,
            width: extent(width),
            height: extent(height),
        }
    }

    fn logical(self) -> [f64; 4] {
        [
            self.x as f64,
            self.y as f64,
            self.width as f64,
            self.height as f64,
        ]
        .map(|n| (n / self.scale).round())
    }

    pub fn record(self, geometry: &mut Value) -> bool {
        let [x, y, width, height] = self.logical();
        let normal = json!({"x": x as i32, "y": y as i32,
            "width": width as u32, "height": height as u32});
        // Write the optional hint only if the usual round trip loses pixels.
        let extra =
            (Self::from_logical([x, y, width, height], self.scale) != self).then(|| json!(self));
        let changed =
            geometry["normalBounds"] != normal || geometry.get("normalPixels") != extra.as_ref();
        geometry["normalBounds"] = normal;
        if let Some(value) = extra {
            geometry["normalPixels"] = value;
        } else if let Some(object) = geometry.as_object_mut() {
            object.remove("normalPixels");
        }
        changed
    }

    // Only accept a hint matching the fitted rectangle on the same display.
    // Invalid or stale values cannot move a window outside the work area.
    pub fn restore(self, geometry: &Value, work: (i32, i32, u32, u32)) -> Self {
        let Some(saved) = geometry
            .get("normalPixels")
            .and_then(|p| serde_json::from_value::<Self>(p.clone()).ok())
        else {
            return self;
        };
        let (x, y, w, h) = work;
        if saved.scale == self.scale
            && saved.logical() == self.logical()
            && saved.x >= x
            && saved.y >= y
            && i64::from(saved.x) + i64::from(saved.width) <= i64::from(x) + i64::from(w)
            && i64::from(saved.y) + i64::from(saved.height) <= i64::from(y) + i64::from(h)
        {
            saved
        } else {
            self
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recovers_integer_sessions_and_distinguishes_adjacent_pixels() {
        let work = (0, 0, 2560, 1368);
        let default = PixelBounds::from_logical([253., 56., 1201., 800.], 1.5);
        assert_eq!((default.x, default.width), (380, 1801));
        let mut state = json!({"maximized": false, "displayId": "main"});
        assert!(default.record(&mut state));
        assert_eq!(
            state["normalBounds"],
            json!({"x":253,"y":56,"width":1201,"height":800})
        );
        assert!(state.get("normalPixels").is_none());
        let widened = PixelBounds {
            width: 1802,
            x: 379,
            ..default
        };
        assert!(widened.record(&mut state));
        assert_eq!(default.restore(&state, work), widened);
        assert!(!widened.record(&mut state));
        assert!(default.record(&mut state));
        assert!(state.get("normalPixels").is_none());
        assert_eq!(state["displayId"], "main");
        assert_eq!(state["maximized"], false);
    }

    #[test]
    fn fractional_rectangles_round_trip_without_drift() {
        for scale in [1.0, 1.25, 1.5, 1.75, 2.0] {
            for dx in 0..12 {
                let rect = PixelBounds {
                    scale,
                    x: -1900 + dx,
                    y: 20 + dx,
                    width: 1201 + dx as u32,
                    height: 805 + dx as u32,
                };
                let mut state = json!({});
                rect.record(&mut state);
                let fitted = PixelBounds::from_logical(rect.logical(), scale);
                assert_eq!(fitted.restore(&state, (-1920, 0, 1920, 1080)), rect);
            }
        }
    }

    #[test]
    fn ignores_stale_malformed_or_offscreen_precision() {
        let mut state = json!({});
        let saved = PixelBounds {
            scale: 1.5,
            x: 379,
            y: 84,
            width: 1802,
            height: 1200,
        };
        saved.record(&mut state);
        let work = (0, 0, 2560, 1368);
        let fitted = PixelBounds::from_logical(saved.logical(), saved.scale);
        for other in [
            PixelBounds::from_logical(saved.logical(), 1.25),
            PixelBounds {
                width: 1200,
                ..fitted
            },
        ] {
            assert_eq!(other.restore(&state, work), other);
        }
        assert_eq!(fitted.restore(&state, (380, 0, 2180, 1368)), fitted);
        state["normalPixels"]["width"] = json!(-1);
        assert_eq!(fitted.restore(&state, work), fitted);
    }
}
