@state @hooks @fleet
Feature: The tab and the fleet say which sessions need me
  F06, F07, F45, C2, C4. Claude Code's hooks drive each session's state; the tab and the fleet row
  show it, and a permission prompt marks the session until the operator answers it; the collapsed
  fleet rail counts it.

  @smoke
  Scenario: A turn shows as working on the tab and in the fleet, then idle
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I ask "alpha" to run "sleep 20" in its shell
    Then the tab of "alpha" shows it as "working"
    And the fleet lists "alpha" as "working"
    And the fleet counts 1 working, 0 needing me and 0 unread
    And "alpha" finishes its turn
    And the fleet lists "alpha" as "idle"
    And the fleet counts 0 working, 0 needing me and 0 unread

  Scenario: A turn that ends out of view leaves the session unread until I look
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    And a session "beta" is ready in "beta"
    When I ask "alpha" to run "sleep 10" in its shell
    And I switch to "beta"
    Then "alpha" finishes its turn
    And "alpha" is marked unread
    And the fleet counts 0 working, 0 needing me and 1 unread
    When I switch to "alpha"
    Then "alpha" is not marked unread

  Scenario: A permission prompt marks the session as needing me until I answer
    Given AugDeck asks before the agent uses a tool
    And AugDeck is running
    And a session "alpha" is ready in "alpha"
    And a session "beta" is ready in "beta"
    When I ask "alpha" to run "touch approved.txt" in its shell
    And I switch to "beta"
    Then the tab of "alpha" shows it as "needs you"
    And the fleet lists "alpha" as "needs you"
    And the fleet counts 0 working, 1 needing me and 0 unread
    And the folder "alpha" does not hold the file "approved.txt"
    When I close the "fleet"
    Then the collapsed "fleet" counts 1
    When I switch to "alpha"
    And I allow it in the terminal
    Then "alpha" finishes its turn
    And the folder "alpha" holds the file "approved.txt"
    And the fleet counts 0 working, 0 needing me and 0 unread
