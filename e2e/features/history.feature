@history @sessions
Feature: Archived sessions leave the strip and come back from the history
  F33, C1 2.5.0, C4. Archiving takes a session off the strip and ends its process; the history and
  the palette find it, and restoring it brings back the same conversation.

  Scenario: Archive from the tab menu, restore from the history
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    And a session "beta" is ready in "beta"
    When I tell "beta" the secret word "otter"
    And I archive "beta" from its tab menu
    Then "beta" is gone from the tab strip and the fleet
    And 1 Claude Code process runs under AugDeck
    When I open the history
    Then the history lists "beta"
    When I restore "beta" from the history
    Then "beta" has a tab
    And the tab of "beta" is the active one
    And "beta" is ready
    When I ask "beta" to show the secret word as its goal
    Then the fleet shows the goal "otter" for "beta"

  Scenario: An archived session stays archived across a restart and is found from the palette
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    And a session "beta" is ready in "beta"
    When I ask "beta" to set its goal to "side quest"
    And I archive "beta" from its tab menu
    And AugDeck restarts
    Then the page shows AugDeck connected with 1 session
    And the tab strip shows 1 session
    When I search the palette for "beta"
    Then the palette offers "beta" as archived
    When I pick "beta" from the palette
    Then "beta" has a tab
    And "beta" is ready
    And the fleet shows the goal "side quest" for "beta"
