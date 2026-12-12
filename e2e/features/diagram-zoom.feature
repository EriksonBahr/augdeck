@panels
Feature: The operator zooms and pans a diagram too large for its panel
  F40, C6 4.2.0. A mermaid panel opens fitted to its width; ctrl and the wheel zoom at the pointer,
  a drag pans, a plain wheel only scrolls, and a double click goes back to fit.

  Scenario: A wide diagram zooms in, pans, and goes back to fit
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I ask "alpha" to draw the wide diagram "flow" titled "Order flow"
    Then the diagram is fitted to the panel
    When I scroll over the diagram with the wheel
    Then the diagram is still fitted
    When I zoom into the diagram with ctrl and the wheel
    Then the diagram is drawn larger than fitted
    When I drag the diagram to the left
    Then the view has moved along the diagram
    When I double-click the diagram
    Then the diagram is fitted to the panel
