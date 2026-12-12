@sessions @panels @feedback @parking @layout @fleet @state
Feature: Journey: an afternoon of side quests
  A second sitting: a panel kind AugDeck lacks becomes a report the operator dismisses, a session
  is parked to free memory, zen mode for a focused turn, and the parked session comes back with its
  conversation.

  @journey
  Scenario: Report, park, focus in zen, come back to the parked session
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    And a session "beta" is ready in "beta"
    When I ask "beta" to show the generic panel "gauge" titled "Coverage gauge"
    Then the panel "gauge" renders as a "other" panel
    And AugDeck has 1 report to file
    When I open the reports
    Then the reports list one report of a missing "circular gauge" component
    When I dismiss the report
    And I close the reports
    Then AugDeck has no report to file
    When I tell "beta" the secret word "lantern"
    And I park "beta" from the fleet
    Then "beta" is parked
    And 1 Claude Code process runs under AugDeck
    When I switch to "alpha"
    And I remember the terminal
    And I turn zen mode on
    Then zen mode shows only the terminal
    When I ask "alpha" to set its goal to "focus time"
    And I turn zen mode off
    Then the terminal is the same one
    And the fleet shows the goal "focus time" for "alpha"
    When I switch to "beta"
    Then the terminal of "beta" was sent its frozen screen showing "lantern", then resumed
    And "beta" is ready
    When I ask "beta" to show the secret word as its goal
    Then the fleet shows the goal "lantern" for "beta"
    And 2 Claude Code processes run under AugDeck
