// Which kind of picture-in-picture the browser offers, and whose video floats.
//
// No SDK import: index.html passes the window and the participants, and the
// tests pass plain objects.

/**
 * What the browser offers:
 * - `document`: Document Picture-in-Picture (Chromium): a small always-on-top
 *   window that can hold any HTML, so the video and the call's buttons.
 * - `video`: picture-in-picture of one video element (most browsers), with
 *   the browser's own buttons only.
 * - `none`: neither; the call stays in its tab.
 */
export function pipKind(win) {
  if (win?.documentPictureInPicture && typeof win.documentPictureInPicture.requestWindow === 'function') return 'document';
  if (win?.document?.pictureInPictureEnabled) return 'video';
  return 'none';
}

/**
 * Whose camera floats: the pinned participant while they have video, else
 * the first remote participant with video in join order, else nobody.
 * `people` is [{ identity, hasVideo }] in the order they joined.
 */
export function pickFeatured(people, pinned) {
  const withVideo = (people ?? []).filter((p) => p.hasVideo);
  if (pinned && withVideo.some((p) => p.identity === pinned)) return pinned;
  return withVideo[0]?.identity ?? null;
}

/** The size of the floating window for a picture of `width` x `height`, at most `max` pixels wide, plus room for the buttons. */
export function windowSize(width, height, { max = 360, controls = 48 } = {}) {
  const ratio = width > 0 && height > 0 ? height / width : 9 / 16;
  return { width: max, height: Math.round(max * ratio) + controls };
}

/** The label of the Pop out button for each state. */
export function popOutLabel(kind, open) {
  if (kind === 'none') return 'Picture-in-picture is not available in this browser';
  return open ? 'Back to the tab' : 'Pop out';
}
