use serde::{Deserialize, Serialize};

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ContentBlock {
    pub top: f64,
    pub bottom: f64,
    #[serde(default)]
    pub is_heading: bool,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PageSlice {
    pub y_start: f64,
    pub y_end: f64,
}

/// Native Rust both-sides paragraph-aware page breaker.
/// Offloads large-document pagination off the JS main thread so splitting even
/// 100+ page documents executes in microseconds with zero UI stutter:
/// - Verifies BOTH the end of page N's last block AND the start of page N+1's first block
/// - Merges overlapping or tight (< 2px) blocks into indivisible bands
/// - Prevents orphan headings at the bottom of any page
pub fn compute_paragraph_aware_breaks(
    blocks: &[ContentBlock],
    total_height: f64,
    target_height: f64,
    min_page_height: f64,
) -> Vec<PageSlice> {
    let safe_total = total_height.ceil().max(1.0);
    if safe_total <= target_height * 1.15 {
        return vec![PageSlice {
            y_start: 0.0,
            y_end: safe_total,
        }];
    }

    let mut sorted: Vec<ContentBlock> = blocks
        .iter()
        .filter(|b| b.top.is_finite() && b.bottom.is_finite() && b.bottom > b.top + 4.0)
        .map(|b| ContentBlock {
            top: b.top.max(0.0),
            bottom: b.bottom.min(safe_total),
            is_heading: b.is_heading,
        })
        .collect();

    sorted.sort_by(|a, b| {
        a.top
            .total_cmp(&b.top)
            .then_with(|| a.bottom.total_cmp(&b.bottom))
    });

    let mut bands: Vec<ContentBlock> = Vec::with_capacity(sorted.len());
    for b in sorted {
        if let Some(prev) = bands.last_mut() {
            if b.top < prev.bottom + 2.0 {
                prev.bottom = prev.bottom.max(b.bottom);
                prev.is_heading = prev.is_heading && b.is_heading;
                continue;
            }
        }
        bands.push(b);
    }

    if bands.is_empty() {
        let mut out = Vec::new();
        let mut y = 0.0;
        while y < safe_total {
            let end = (y + target_height).min(safe_total);
            out.push(PageSlice {
                y_start: y,
                y_end: end,
            });
            y = end;
        }
        return out;
    }

    let safe_cut = |prev: &ContentBlock, next: Option<&ContentBlock>| -> f64 {
        match next {
            None => (prev.bottom.ceil() + 4.0).min(safe_total),
            Some(n) => {
                let gap = n.top - prev.bottom;
                if gap >= 6.0 {
                    let mid = ((prev.bottom + n.top) / 2.0).round();
                    mid.max(prev.bottom.ceil() + 2.0).min(n.top.floor() - 2.0)
                } else {
                    (n.top.floor() - 1.0).max(prev.bottom.ceil())
                }
            }
        }
    };

    let mut slices = Vec::new();
    let mut page_start = 0.0;
    let mut band_idx = 0usize;

    while page_start < safe_total - 20.0 {
        let ideal_end = page_start + target_height;
        if ideal_end >= safe_total - 140.0 {
            slices.push(PageSlice {
                y_start: page_start,
                y_end: safe_total,
            });
            break;
        }

        while band_idx < bands.len() && bands[band_idx].bottom <= page_start + 4.0 {
            band_idx += 1;
        }

        let mut last_fit: Option<usize> = None;
        for i in band_idx..bands.len() {
            let band = &bands[i];
            let next_band = bands.get(i + 1);
            if band.bottom > ideal_end {
                break;
            }
            if let Some(nb) = next_band {
                if nb.top < band.bottom {
                    continue;
                }
            }
            last_fit = Some(i);
        }

        // Prevent orphan heading at bottom of page
        if let Some(mut fit_i) = last_fit {
            if fit_i > band_idx && bands[fit_i].is_heading {
                let mut rewind = fit_i;
                while rewind > band_idx && bands[rewind].is_heading {
                    rewind -= 1;
                }
                if bands[rewind].bottom >= page_start + min_page_height * 0.65 {
                    fit_i = rewind;
                }
            }
            last_fit = Some(fit_i);
        }

        let mut cut_y = if let Some(fit_i) = last_fit {
            band_idx = fit_i + 1;
            safe_cut(&bands[fit_i], bands.get(fit_i + 1))
        } else if band_idx < bands.len() {
            let cut = safe_cut(&bands[band_idx], bands.get(band_idx + 1));
            band_idx += 1;
            cut
        } else {
            ideal_end.min(safe_total)
        };

        if cut_y <= page_start + 40.0 {
            cut_y = ideal_end.min(safe_total);
        }

        let clamped_end = cut_y.min(safe_total);
        slices.push(PageSlice {
            y_start: page_start,
            y_end: clamped_end,
        });
        page_start = clamped_end;
    }

    slices
        .into_iter()
        .filter(|s| s.y_end > s.y_start + 4.0)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn respects_both_paragraph_boundaries_and_avoids_orphan_headings() {
        let blocks = vec![
            ContentBlock { top: 40.0, bottom: 420.0, is_heading: false },
            ContentBlock { top: 440.0, bottom: 880.0, is_heading: false },
            ContentBlock { top: 910.0, bottom: 960.0, is_heading: true },
            ContentBlock { top: 980.0, bottom: 1320.0, is_heading: false },
            ContentBlock { top: 1340.0, bottom: 1800.0, is_heading: false },
        ];
        let slices = compute_paragraph_aware_breaks(&blocks, 1860.0, 1040.0, 520.0);
        assert!(slices.len() >= 2);
        assert!(slices[0].y_end >= 882.0 && slices[0].y_end <= 908.0);
        assert_eq!(slices[1].y_start, slices[0].y_end);
    }
}
