use serde::Serialize;

use super::exif::ExifMetadata;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PhotoFilterMetadata {
    pub path: String,
    pub camera: Option<String>,
    pub lens: Option<String>,
    pub focal_length_mm: Option<f64>,
    pub date_taken: Option<String>,
    pub capture_time: Option<String>,
}

impl PhotoFilterMetadata {
    pub fn from_exif(path: String, metadata: &ExifMetadata) -> Self {
        Self {
            path,
            camera: metadata
                .camera_model
                .clone()
                .or_else(|| metadata.camera_make.clone()),
            lens: metadata
                .lens_model
                .clone()
                .or_else(|| metadata.lens_make.clone()),
            focal_length_mm: metadata.focal_length_mm.or_else(|| {
                metadata
                    .focal_length
                    .as_deref()
                    .and_then(parse_focal_length_mm)
            }),
            date_taken: metadata.date_taken.as_deref().and_then(normalize_date),
            capture_time: metadata
                .date_taken
                .as_deref()
                .and_then(normalize_capture_time),
        }
    }
}

pub fn normalize_date(value: &str) -> Option<String> {
    let day = value.trim().split([' ', 'T']).next()?.trim();
    let normalized = if day.len() >= 10 && day.as_bytes().get(4) == Some(&b':') {
        format!("{}-{}-{}", &day[0..4], &day[5..7], &day[8..10])
    } else {
        day.get(..10)?.to_string()
    };
    valid_calendar_day(&normalized).then_some(normalized)
}

fn normalize_capture_time(value: &str) -> Option<String> {
    let mut parts = value.trim().split([' ', 'T']);
    let date = normalize_date(parts.next()?)?;
    let time = parts.next()?;
    let time = time.get(..8)?;
    let timestamp = format!("{date} {time}");
    valid_clock_time(time).then_some(timestamp)
}

fn parse_focal_length_mm(value: &str) -> Option<f64> {
    value
        .trim()
        .trim_end_matches("mm")
        .trim()
        .parse::<f64>()
        .ok()
}

fn valid_calendar_day(value: &str) -> bool {
    if value.len() != 10
        || value.as_bytes()[4] != b'-'
        || value.as_bytes()[7] != b'-'
    {
        return false;
    }
    let year = value[..4].parse::<i32>().unwrap_or(0);
    let month = value[5..7].parse::<u32>().unwrap_or(0);
    let day = value[8..10].parse::<u32>().unwrap_or(0);
    let days = [31, leap_days(year), 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    year > 0
        && days
            .get(month.saturating_sub(1) as usize)
            .is_some_and(|days| (1..=*days).contains(&day))
}

fn leap_days(year: i32) -> u32 {
    if year % 4 == 0 && (year % 100 != 0 || year % 400 == 0) {
        29
    } else {
        28
    }
}

fn valid_clock_time(value: &str) -> bool {
    value.len() == 8
        && value.as_bytes()[2] == b':'
        && value.as_bytes()[5] == b':'
        && value[..2].parse::<u32>().is_ok_and(|n| n < 24)
        && value[3..5].parse::<u32>().is_ok_and(|n| n < 60)
        && value[6..].parse::<u32>().is_ok_and(|n| n < 60)
}
