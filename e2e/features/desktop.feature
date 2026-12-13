@desktop @no-agent
Feature: The desktop app runs AugDeck and cleans up after itself
  F34, F26, F44. The Electron app from the working tree, on a temp home and a free port: it starts
  its own daemon when none answers, uses one that already does, and quitting leaves nothing of its
  own behind. On macOS the tab strip is the window's title bar. Opt-in: `pnpm e2e:desktop`.

  Scenario: The app starts its own daemon and quitting ends it
    Given the desktop app is built
    When I start the desktop app
    Then its window shows AugDeck connected with 0 sessions
    And on macOS its tab strip is the window's title bar
    And the daemon serving its window is a child of the app
    When I quit the desktop app
    Then nothing the app started is left running and its port is free

  Scenario: The app uses a daemon that already answers and leaves it running
    Given the desktop app is built
    And AugDeck is running
    When I start the desktop app on the same home and port
    Then its window shows AugDeck connected with 0 sessions
    And the daemon serving its window is not one of its own
    When I quit the desktop app
    Then AugDeck is still running
