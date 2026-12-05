//! Instants are stored as RFC 3339 with the offset they were recorded in, so an
//! entry keeps the wall-clock time it was worked at even after travel, plus
//! epoch milliseconds for ordering and overlap checks.

use chrono::{
    DateTime, FixedOffset, Local, LocalResult, NaiveDate, NaiveDateTime, SecondsFormat, TimeZone,
    Timelike, Utc,
};
use chrono_tz::Tz;

/// The time zone hora decides local time in: "today", times given without an
/// offset, and the offset a clock-derived time is recorded with. The
/// operator's `timezone` setting, kept in hora's data so it travels with a
/// read copy or a move to another node; unset, the host's zone. A Tracon node
/// starts hora with an empty environment, so on a host in UTC the fallback
/// is UTC. Every local-time decision goes through this type; nothing else in
/// hora reads `Local`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Zone {
    /// No setting: the host's local time zone.
    Host,
    /// The operator's setting.
    Named(Tz),
}

impl Zone {
    /// An IANA zone name, such as `Asia/Kolkata`.
    pub fn parse_name(raw: &str) -> Result<Tz, String> {
        let raw = raw.trim();
        raw.parse::<Tz>().map_err(|_| {
            format!("`{raw}` is not an IANA time zone; use a name such as Asia/Kolkata or UTC")
        })
    }

    /// `instant` in this zone, in whole seconds, which keep stored values
    /// and spans tidy.
    pub fn at(self, instant: DateTime<Utc>) -> DateTime<FixedOffset> {
        let local = match self {
            Self::Host => instant.with_timezone(&Local).fixed_offset(),
            Self::Named(tz) => instant.with_timezone(&tz).fixed_offset(),
        };
        local.with_nanosecond(0).unwrap_or(local)
    }

    pub fn now(self) -> DateTime<FixedOffset> {
        self.at(Utc::now())
    }

    /// Epoch milliseconds in this zone, as [`Zone::now`] gives a time.
    pub fn at_ms(self, ms: i64) -> Option<DateTime<FixedOffset>> {
        Utc.timestamp_millis_opt(ms).single().map(|i| self.at(i))
    }

    pub fn today(self) -> NaiveDate {
        self.now().date_naive()
    }

    /// RFC 3339 with an offset, kept as given, or a naive time read in this
    /// zone (see [`parse_instant_in`]).
    pub fn parse_instant(self, raw: &str) -> Result<DateTime<FixedOffset>, String> {
        match self {
            Self::Host => parse_instant_in(raw, &Local),
            Self::Named(tz) => parse_instant_in(raw, &tz),
        }
    }

    /// Whether this is the operator's setting rather than the host fallback.
    pub fn is_set(self) -> bool {
        matches!(self, Self::Named(_))
    }

    /// The IANA name: the setting's, or the host's when it can be told
    /// (`TZ`, or where `/etc/localtime` links into a zoneinfo directory).
    pub fn name(self) -> Option<String> {
        match self {
            Self::Named(tz) => Some(tz.name().to_string()),
            Self::Host => host_zone_name(),
        }
    }
}

fn host_zone_name() -> Option<String> {
    if let Some(tz) = std::env::var("TZ").ok().filter(|v| !v.is_empty()) {
        return Zone::parse_name(tz.trim_start_matches(':'))
            .ok()
            .map(|tz| tz.name().to_string());
    }
    let target = std::fs::read_link("/etc/localtime").ok()?;
    let target = target.to_str()?;
    let (_, name) = target.split_once("zoneinfo/")?;
    Zone::parse_name(name).ok().map(|tz| tz.name().to_string())
}

pub fn format(instant: &DateTime<FixedOffset>) -> String {
    instant.to_rfc3339_opts(SecondsFormat::Secs, true)
}

pub fn utc_now() -> String {
    chrono::Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true)
}

pub fn parse_date(raw: &str) -> Result<NaiveDate, String> {
    let date = NaiveDate::parse_from_str(raw.trim(), "%Y-%m-%d")
        .map_err(|_| format!("`{raw}` is not a date; use YYYY-MM-DD"))?;
    if !(2000..=2100).contains(&chrono::Datelike::year(&date)) {
        return Err(format!("`{raw}` is out of range"));
    }
    Ok(date)
}

/// RFC 3339 with an offset, or a naive `YYYY-MM-DD HH:MM[:SS]` (space or `T`)
/// read in `zone`.
pub fn parse_instant_in<Z: TimeZone>(raw: &str, zone: &Z) -> Result<DateTime<FixedOffset>, String> {
    let raw = raw.trim();
    if let Ok(instant) = DateTime::parse_from_rfc3339(raw) {
        return Ok(instant.with_nanosecond(0).unwrap_or(instant));
    }
    let naive = [
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%dT%H:%M:%S",
        "%Y-%m-%d %H:%M",
        "%Y-%m-%dT%H:%M",
    ]
    .iter()
    .find_map(|pattern| NaiveDateTime::parse_from_str(raw, pattern).ok())
    .ok_or_else(|| {
        format!("`{raw}` is not a time; use RFC 3339 or YYYY-MM-DD HH:MM in local time")
    })?;
    match zone.from_local_datetime(&naive) {
        LocalResult::Single(instant) => Ok(instant.fixed_offset()),
        LocalResult::Ambiguous(earlier, _) => Ok(earlier.fixed_offset()),
        LocalResult::None => Err(format!(
            "`{raw}` does not exist in local time (a clock change); give an offset"
        )),
    }
}

/// Whole minutes between two instants, rounded to nearest.
pub fn span_minutes(start: &DateTime<FixedOffset>, end: &DateTime<FixedOffset>) -> i64 {
    let seconds = (*end - *start).num_seconds();
    (seconds + 30) / 60
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono_tz::Asia::Kolkata;

    fn utc(raw: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(raw)
            .unwrap()
            .with_timezone(&Utc)
    }

    #[test]
    fn a_named_zone_decides_the_offset_and_the_day_near_midnight() {
        // 19:00 UTC is half past midnight the next day in Kolkata.
        let instant = utc("2026-11-30T19:00:00.750Z");
        let kolkata = Zone::Named(Kolkata).at(instant);
        assert_eq!(format(&kolkata), "2026-12-01T00:30:00+05:30");
        assert_eq!(kolkata.date_naive().to_string(), "2026-12-01");
        let in_utc = Zone::Named(chrono_tz::UTC).at(instant);
        assert_eq!(format(&in_utc), "2026-11-30T19:00:00Z");
        assert_eq!(in_utc.date_naive().to_string(), "2026-11-30");
        let ms = instant.timestamp_millis();
        assert_eq!(Zone::Named(Kolkata).at_ms(ms), Some(kolkata));
    }

    #[test]
    fn naive_times_are_read_in_the_zone_and_offsets_are_kept() {
        let zone = Zone::Named(Kolkata);
        assert_eq!(
            format(&zone.parse_instant("2026-12-01 09:15").unwrap()),
            "2026-12-01T09:15:00+05:30"
        );
        assert_eq!(
            format(&zone.parse_instant("2026-12-01T09:15:00-05:00").unwrap()),
            "2026-12-01T09:15:00-05:00"
        );
        let new_york = Zone::Named(chrono_tz::America::New_York);
        assert_eq!(
            format(&new_york.parse_instant("2026-07-01 09:15").unwrap()),
            "2026-07-01T09:15:00-04:00"
        );
    }

    #[test]
    fn zone_names_are_iana_names() {
        assert_eq!(Zone::parse_name(" Asia/Kolkata ").unwrap(), Kolkata);
        assert_eq!(Zone::parse_name("UTC").unwrap(), chrono_tz::UTC);
        for bad in ["", "Mars/Olympus", "+05:30", "IST5"] {
            assert!(Zone::parse_name(bad).is_err(), "{bad:?}");
        }
        assert!(Zone::Named(Kolkata).is_set());
        assert!(!Zone::Host.is_set());
        assert_eq!(Zone::Named(Kolkata).name().as_deref(), Some("Asia/Kolkata"));
    }
}
