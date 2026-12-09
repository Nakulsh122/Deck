import type { Shortcut } from './parser';

export const DEFAULT_SHORTCUTS: Shortcut[] = [
  // System & Window Switching (starts with Alt + Tab)
  {
    id: 'sys-alt-tab',
    folder: 'System',
    keys: 'Alt + Tab',
    command: 'Switch Window',
  },
  {
    id: 'sys-next-tab',
    folder: 'System',
    keys: 'Ctrl + Tab',
    command: 'Next Browser Tab',
  },
  {
    id: 'sys-prev-tab',
    folder: 'System',
    keys: 'Ctrl + Shift + Tab',
    command: 'Prev Browser Tab',
  },
  {
    id: 'sys-close-tab',
    folder: 'System',
    keys: 'Ctrl + W',
    command: 'Close Tab',
  },
  {
    id: 'sys-show-desktop',
    folder: 'System',
    keys: 'Win + D',
    command: 'Show Desktop',
  },
  {
    id: 'sys-task-view',
    folder: 'System',
    keys: 'Win + Tab',
    command: 'Task View',
  },

  // YouTube Controls
  {
    id: 'yt-play-pause',
    folder: 'YouTube',
    keys: 'K',
    command: 'Play / Pause',
  },
  {
    id: 'yt-back-10',
    folder: 'YouTube',
    keys: 'J',
    command: 'Back 10s',
  },
  {
    id: 'yt-forward-10',
    folder: 'YouTube',
    keys: 'L',
    command: 'Forward 10s',
  },
  {
    id: 'yt-mute',
    folder: 'YouTube',
    keys: 'M',
    command: 'Mute / Unmute',
  },
  {
    id: 'yt-fullscreen',
    folder: 'YouTube',
    keys: 'F',
    command: 'Fullscreen',
  },
  {
    id: 'yt-captions',
    folder: 'YouTube',
    keys: 'C',
    command: 'Captions',
  },
  {
    id: 'yt-next-video',
    folder: 'YouTube',
    keys: 'Shift + N',
    command: 'Next Video',
  },
  {
    id: 'yt-prev-video',
    folder: 'YouTube',
    keys: 'Shift + P',
    command: 'Prev Video',
  },

  // Spotify / Global Audio Controls
  {
    id: 'sp-play-pause',
    folder: 'Spotify',
    keys: 'AudioPlay',
    command: 'Play / Pause',
  },
  {
    id: 'sp-next-track',
    folder: 'Spotify',
    keys: 'AudioNext',
    command: 'Next Track',
  },
  {
    id: 'sp-prev-track',
    folder: 'Spotify',
    keys: 'AudioPrev',
    command: 'Prev Track',
  },
  {
    id: 'sp-vol-up',
    folder: 'Spotify',
    keys: 'AudioVolUp',
    command: 'Volume Up',
  },
  {
    id: 'sp-vol-down',
    folder: 'Spotify',
    keys: 'AudioVolDown',
    command: 'Volume Down',
  },
  {
    id: 'sp-mute',
    folder: 'Spotify',
    keys: 'AudioMute',
    command: 'Mute Audio',
  },

  // Media & Browser General
  {
    id: 'med-play',
    folder: 'Media',
    keys: 'AudioPlay',
    command: 'Play / Pause',
  },
  {
    id: 'med-vol-up',
    folder: 'Media',
    keys: 'AudioVolUp',
    command: 'Volume Up',
  },
  {
    id: 'med-vol-down',
    folder: 'Media',
    keys: 'AudioVolDown',
    command: 'Volume Down',
  },
  {
    id: 'med-mute',
    folder: 'Media',
    keys: 'AudioMute',
    command: 'Mute',
  },
  {
    id: 'med-refresh',
    folder: 'Media',
    keys: 'Ctrl + R',
    command: 'Refresh Page',
  },
  {
    id: 'med-reopen-tab',
    folder: 'Media',
    keys: 'Ctrl + Shift + T',
    command: 'Reopen Tab',
  },
];
