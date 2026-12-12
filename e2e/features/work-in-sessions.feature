@sessions @terminal
Feature: Open sessions, talk to the agent in each, close them
  F02, F04, F05, F27. A session is a real Claude Code in a folder the operator picks, shown as a
  tab with its own terminal; only the active one is mounted.

  @smoke
  Scenario: Open a session in a project folder and get an answer
    Given AugDeck is running
    And a project folder "alpha"
    When I open a session "alpha" in "alpha"
    Then "alpha" has a tab
    And the tab of "alpha" is the active one
    And "alpha" is ready
    And the terminal shows the session "alpha"
    When I ask "alpha" to set its goal to "first answer"
    Then the fleet shows the goal "first answer" for "alpha"
    And "alpha" worked and went back to idle

  Scenario: A second session opens in its own tab with its own terminal
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    And a project folder "beta"
    When I open a session "beta" in "beta"
    Then the tab strip shows 2 sessions
    And "beta" is ready
    And the tab of "beta" is the active one
    And the terminal shows the session "beta"
    And only one terminal is mounted
    When I switch to "alpha"
    Then the terminal shows the session "alpha"
    And only one terminal is mounted
    And 2 Claude Code processes run under AugDeck

  Scenario: Each session answers in its own conversation
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    And a session "beta" is ready in "beta"
    When I ask "beta" to set its goal to "beta goal"
    And I ask "alpha" to set its goal to "alpha goal"
    Then the fleet shows the goal "alpha goal" for "alpha"
    And the fleet shows the goal "beta goal" for "beta"

  Scenario: Closing a session asks first and ends its agent
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    And a session "beta" is ready in "beta"
    When I close "beta"
    Then "beta" is gone from the tab strip and the fleet
    And 1 Claude Code process runs under AugDeck
    And the tab of "alpha" is the active one

  Scenario: Renaming a session renames its tab and its fleet row
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I rename "alpha" to "api work"
    Then "api work" has a tab
    And the fleet lists "api work" as "idle"

  @no-agent
  Scenario: A folder that is not an absolute path opens nothing
    Given AugDeck is running
    When I try to open a session in the relative folder "projects/alpha"
    Then the new session dialog asks for an absolute path
    And no session was opened
