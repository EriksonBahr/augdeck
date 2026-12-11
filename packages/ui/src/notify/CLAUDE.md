# ui/src/notify

Out-of-terminal signals: OS notifications, badge/title, alert sound.

- Audio is decoration. A blocked `AudioContext` never surfaces as an error or breaks the
  notification path.
