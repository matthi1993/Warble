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
            date_taken: metadata
                .date_taken
                .as_deref()
                .and_then(normalize_date)
                .or_else(|| date_from_filename(&path)),
            capture_time: metadata
                .date_taken
                .as_deref()
                .and_then(normalize_capture_time),
            path,
        }
    }
}

/// Day encoded in a file name as `YYYYMMDD` or `YYYY-MM-DD`, for photos without
/// a capture date (WhatsApp's `IMG-20220816-WA0000.jpg`, `Screenshot_2022-08-16…`).
/// The digits must stand alone, the year must lie in 1900–3000 and the day must exist.
pub fn date_from_filename(path: &str) -> Option<String> {
    let name = path.rsplit(['/', '\\']).next()?;
    let stem = name.rsplit_once('.').map_or(name, |(stem, _)| stem).as_bytes();
    let digits_at = |start: usize, len: usize| {
        stem.get(start..start + len).is_some_and(|run| run.iter().all(u8::is_ascii_digit))
            && !stem.get(start + len).is_some_and(u8::is_ascii_digit)
    };
    (0..stem.len())
        .filter(|&start| start == 0 || !stem[start - 1].is_ascii_digit())
        .find_map(|start| {
            let text = |from: usize, len: usize| std::str::from_utf8(&stem[from..from + len]).ok();
            let (year, month, day) = if digits_at(start, 8) {
                (text(start, 4)?, text(start + 4, 2)?, text(start + 6, 2)?)
            } else if digits_at(start, 4)
                && stem.get(start + 4) == Some(&b'-')
                && digits_at(start + 5, 2)
                && stem.get(start + 7) == Some(&b'-')
                && digits_at(start + 8, 2)
            {
                (text(start, 4)?, text(start + 5, 2)?, text(start + 8, 2)?)
            } else {
                return None;
            };
            let date = format!("{year}-{month}-{day}");
            let in_range = year.parse::<u32>().is_ok_and(|y| (1900..=3000).contains(&y))
                && month.parse::<u32>().is_ok_and(|m| (1..=12).contains(&m))
                && day.parse::<u32>().is_ok_and(|d| (1..=31).contains(&d));
            (in_range && valid_calendar_day(&date)).then_some(date)
        })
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_whatsapp_and_dashed_dates_from_file_names() {
        assert_eq!(date_from_filename("root/WhatsApp Images/IMG-20220816-WA0000.jpg").as_deref(), Some("2022-08-16"));
        assert_eq!(date_from_filename("VID-19991231-WA0001.mp4").as_deref(), Some("1999-12-31"));
        assert_eq!(date_from_filename("Screenshot_2023-02-28-10-11-12.png").as_deref(), Some("2023-02-28"));
        assert_eq!(date_from_filename("PXL_20240229_101112345.jpg").as_deref(), Some("2024-02-29"));
    }

    #[test]
    fn rejects_impossible_or_embedded_dates() {
        for name in [
            "IMG-20221316-WA0000.jpg", // month 13
            "IMG-20220832-WA0000.jpg", // day 32
            "IMG-20230229-WA0000.jpg", // not a leap year
            "IMG-18991231.jpg",        // before 1900
            "IMG-30010101.jpg",        // after 3000
            "DSC123456789.jpg",        // part of a longer number
            "2022-8-16.jpg",
        ] {
            assert_eq!(date_from_filename(name), None, "{name}");
        }
        assert_eq!(date_from_filename("20220816.jpg").as_deref(), Some("2022-08-16"));
        assert_eq!(date_from_filename("2022.0816.jpg"), None);
    }

    #[test]
    fn prefers_the_capture_date_over_the_file_name() {
        let metadata = ExifMetadata { date_taken: Some("2021:01:02 03:04:05".into()), ..ExifMetadata::default() };
        let filter = PhotoFilterMetadata::from_exif("IMG-20220816-WA0000.jpg".into(), &metadata);
        assert_eq!(filter.date_taken.as_deref(), Some("2021-01-02"));
        let undated = PhotoFilterMetadata::from_exif("IMG-20220816-WA0000.jpg".into(), &ExifMetadata::default());
        assert_eq!((undated.date_taken.as_deref(), undated.capture_time), (Some("2022-08-16"), None));
    }
}
