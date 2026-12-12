@parking @fleet
Feature: Idle sessions give their memory back and resume where they were
  F13, F12, C4 eligibility, C5 config. A parked session has no process, keeps its tab and its
  scrollback, and picks its conversation back up when resumed.

  @fixme
  Scenario: A session parked by hand keeps its conversation readable
    Known bug: the tab in view when its session parks keeps only Claude Code's exit text ("Resume this session with …"); the scrollback search finds nothing of the conversation (F13 acceptance 1).
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I tell "alpha" the secret word "heron"
    And I park "alpha" from the fleet
    Then "alpha" is parked
    And searching the scrollback of "alpha" finds "heron"
    And the fleet lists "alpha" as "parked"
    And 0 Claude Code processes run under AugDeck

  Scenario: Going back to a parked session resumes it with its conversation
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I tell "alpha" the secret word "heron"
    Given a session "beta" is ready in "beta"
    When I park "alpha" from the fleet
    Then "alpha" is parked
    And 1 Claude Code process runs under AugDeck
    When I switch to "alpha"
    Then the terminal of "alpha" was sent its frozen screen showing "heron", then resumed
    And "alpha" is ready
    When I ask "alpha" to show the secret word as its goal
    Then the fleet shows the goal "heron" for "alpha"
    And 2 Claude Code processes run under AugDeck

  @fixme
  Scenario: Resuming the session in view from the fleet brings its terminal back
    Known bug: a resumed session gets a new PTY stream nobody watches; the bus drops viewers when the old PTY exits and the page attaches again only on reconnect or a tab switch.
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I tell "alpha" the secret word "heron"
    And I park "alpha" from the fleet
    Then "alpha" is parked
    When I resume "alpha" from the fleet
    Then "alpha" is ready
    When I ask "alpha" to show the secret word as its goal
    Then the fleet shows the goal "heron" for "alpha"

  Scenario: The policy parks a session left idle and spares the one kept hot
    Given AugDeck parks sessions left idle for 1 minute
    And AugDeck is running
    And a session "beta" is ready in "beta"
    And a session "alpha" is ready in "alpha"
    When I keep "beta" hot
    Then "alpha" is parked
    And the fleet lists "beta" as "idle"
    And 1 Claude Code process runs under AugDeck

  @fixme
  Scenario: A session that answered and was left alone is parked by the policy too
    Known bug: about a minute after a turn Claude Code's idle notification makes the session needs_you (idle_prompt), which C4 never parks, so the policy never parks a session that has answered once.
    Given AugDeck parks sessions left idle for 1 minute
    And AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I tell "alpha" the secret word "heron"
    Then "alpha" is parked
    And 0 Claude Code processes run under AugDeck
