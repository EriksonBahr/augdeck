@panels
Feature: The operator zooms any panel from its header
  F41, C6 4.3.0. Every panel but a diagram has −, its percentage and + in its header; what the panel
  shows is drawn larger or smaller, the header is not, and a live panel's frame is never reloaded.

  Scenario: A typed panel and a live panel zoom in and back, the live one keeping what it showed
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I ask "alpha" to show the task list "plan" titled "Release plan" with:
      | task        | status |
      | write notes | doing  |
    And I remember how large "write notes" is drawn in the panel "plan"
    And I zoom the panel "plan" in to 150%
    Then "write notes" is drawn at 150% in the panel "plan"
    And the header of the panel "plan" is drawn as before
    When I set the panel "plan" back to 100% from its percentage
    Then "write notes" is drawn at 100% in the panel "plan"
    When I ask "alpha" to show the live "details" panel "details" with state '{}'
    And I click "Details" in the panel "details"
    Then the panel "details" shows "Details open"
    When I remember the frame of "details"
    And I remember how large "Details open" is drawn in the panel "details"
    And I zoom the panel "details" in to 150%
    Then "Details open" is drawn at 150% in the panel "details"
    And the panel "details" shows "Details open"
    When I set the panel "details" back to 100% from its percentage
    Then "Details open" is drawn at 100% in the panel "details"
    And the panel "details" shows "Details open"
    And the frame of "details" is the same one
