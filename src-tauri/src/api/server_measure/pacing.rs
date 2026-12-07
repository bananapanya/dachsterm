use std::{collections::VecDeque, time::Duration};
use tokio::time::{Instant, sleep_until};

// Concurrent requests may overlap for a slow endpoint. Keep the start rate independent
// of response times and of the user-selected minimum spacing.
const STARTS_PER_SECOND: usize = 8;

pub(super) struct RequestStarts {
    recent: VecDeque<Instant>,
    interval: Duration,
}

impl RequestStarts {
    pub(super) fn new(interval: Duration) -> Self {
        Self {
            recent: VecDeque::with_capacity(STARTS_PER_SECOND),
            interval,
        }
    }

    fn next(&self) -> Option<Instant> {
        let spaced = *self.recent.back()? + self.interval;
        if self.recent.len() == STARTS_PER_SECOND {
            Some(spaced.max(self.recent[0] + Duration::from_secs(1)))
        } else {
            Some(spaced)
        }
    }

    pub(super) async fn wait(&self) {
        if let Some(at) = self.next()
            && at > Instant::now()
        {
            sleep_until(at).await;
        }
    }

    pub(super) fn record(&mut self, at: Instant) {
        if self.recent.len() == STARTS_PER_SECOND {
            self.recent.pop_front();
        }
        self.recent.push_back(at);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test(start_paused = true)]
    async fn zero_spacing_and_subsecond_spacing_respect_the_rolling_window() {
        for interval in [
            Duration::ZERO,
            Duration::from_millis(40),
            Duration::from_secs(2),
        ] {
            let mut pacing = RequestStarts::new(interval);
            let mut starts = Vec::new();
            for _ in 0..21 {
                pacing.wait().await;
                let at = Instant::now();
                starts.push(at);
                pacing.record(at);
            }
            assert!(starts.windows(2).all(|w| w[1] - w[0] >= interval));
            assert!(
                starts
                    .windows(STARTS_PER_SECOND + 1)
                    .all(|w| w[STARTS_PER_SECOND] - w[0] >= Duration::from_secs(1))
            );
            if interval.is_zero() {
                assert_eq!(starts[0], starts[STARTS_PER_SECOND - 1]);
            }
        }
    }
}
