@persistence @sessions
Feature: Nothing is lost when AugDeck stops
  F12, C5, C4 boot rules. Tabs, panels and scrollback survive a restart or a crash, and a tab picks
  its conversation back up with Claude Code's resume, one session at a time.

  @smoke
  Scenario: After a restart the conversation carries on
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I tell "alpha" the secret word "pelican"
    And AugDeck restarts
    Then the page shows AugDeck connected with 1 session
    And the terminal of "alpha" was sent its frozen screen showing "pelican", then resumed
    And "alpha" is ready
    When I ask "alpha" to show the secret word as its goal
    Then the fleet shows the goal "pelican" for "alpha"

  Scenario: Tabs and panels come back after a crash, and only the session in view starts
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I tell "alpha" the secret word "pelican"
    Given a session "beta" is ready in "beta"
    When I ask "beta" to show the progress "build" titled "Build" at 2 of 5
    And AugDeck crashes and is started again
    Then the page shows AugDeck connected with 2 sessions
    And the tab strip shows 2 sessions
    And "beta" is ready
    And "beta" shows the panel "Build"
    And the progress "build" reads "2/5 files"
    And 1 Claude Code process runs under AugDeck
    When I switch to "alpha"
    Then "alpha" is ready
    And 2 Claude Code processes run under AugDeck

  Scenario: The page says it lost AugDeck and reconnects by itself
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I ask "alpha" to set its goal to "before the stop"
    And AugDeck stops
    Then the page shows it lost AugDeck
    When AugDeck starts again
    Then the page shows AugDeck connected with 1 session
    And "alpha" is ready
    And the fleet shows the goal "before the stop" for "alpha"

  @fixme
  Scenario: A session opened but never used comes back after a restart
    Known bug: Claude Code writes no transcript before the first turn, yet the daemon resumes the bound id; Claude Code exits with "No conversation found" and the tab is dead.
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When AugDeck restarts
    Then "alpha" is ready
    When I ask "alpha" to set its goal to "after the restart"
    Then the fleet shows the goal "after the restart" for "alpha"
