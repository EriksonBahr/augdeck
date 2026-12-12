@groups @fleet
Feature: Groups gather sessions and scope the fleet
  F29, F30, C6, C4 rule 3. A group is a folder of tabs: it counts its members, scopes the fleet
  when selected, and removing it loosens its sessions without ending any.

  Scenario: A session opened in a new group is born inside it
    Given AugDeck is running
    And a project folder "alpha"
    When I open a session "alpha" in "alpha" inside the group "release"
    Then the group "release" shows 1 session
    And "alpha" sits inside the group
    And "alpha" is ready

  Scenario: Selecting a group scopes the fleet; a loose tab brings the whole fleet back
    Given AugDeck is running
    And a session "beta" is ready in "beta"
    And a project folder "alpha"
    When I open a session "alpha" in "alpha" inside the group "release"
    And I select the group "release"
    Then the fleet is scoped to "release"
    And the fleet lists only "alpha"
    When I switch to "beta"
    Then the fleet is not scoped
    And the fleet lists only "alpha" and "beta"
    When I select the group "release"
    And I show the whole fleet
    Then the fleet is not scoped
    And the fleet lists only "alpha" and "beta"

  Scenario: Removing a group with sessions asks, then leaves them loose and running
    Given AugDeck is running
    And a project folder "alpha"
    When I open a session "alpha" in "alpha" inside the group "release"
    Then "alpha" is ready
    When I remove the group "release" from its menu
    Then AugDeck asks before 1 session goes loose
    When I confirm the removal
    Then the group "release" is gone
    And "alpha" is a loose session
    And 1 Claude Code process runs under AugDeck
    And the fleet lists "alpha" as "idle"

  @no-agent
  Scenario: An empty group made from the strip menu survives a restart and goes without asking
    Given AugDeck is running
    When I create the group "later" from the tab strip menu
    Then the group "later" shows 0 sessions
    When AugDeck restarts
    Then the group "later" shows 0 sessions
    When I rename the group "later" to "someday" from its menu
    Then the group "someday" shows 0 sessions
    When I remove the group "someday" from its menu
    Then the group "someday" is gone
