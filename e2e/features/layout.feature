@layout @terminal
Feature: Docks move around a terminal that is never rebuilt
  F04, F05, F18, C6. The fleet and the context dock open, close and resize beside the terminal;
  none of that remounts it, and the docks the operator left open come back after a reload.

  @smoke
  Scenario: Opening, closing and resizing docks keeps the same live terminal
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I remember the terminal
    And I open the "fleet"
    And I open the "context dock"
    And I make the context dock narrower
    And I close the "fleet"
    And I toggle the "context dock" with the leader key
    Then the "context dock" is closed
    And the terminal is the same one
    When I ask "alpha" to set its goal to "after the docks moved"
    Then the fleet shows the goal "after the docks moved" for "alpha"

  Scenario: Zen mode leaves only the terminal, and leaving it brings the docks back
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I open the "fleet"
    And I remember the terminal
    And I turn zen mode on
    Then zen mode shows only the terminal
    And the terminal is the same one
    When I turn zen mode off
    Then the "fleet" is open
    And the terminal is the same one

  @no-agent
  Scenario: The docks left open come back after a reload
    Given AugDeck is running
    When I open the "fleet"
    And I toggle the "context dock" with the leader key
    Then AugDeck has saved the layout with the "fleet" open
    And AugDeck has saved the layout with the "context dock" open
    When I reload the page
    Then the "fleet" is open
    And the "context dock" is open
