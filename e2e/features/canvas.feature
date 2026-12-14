@canvas
Feature: The agent shows a design file as boards the operator uses, comments on and saves
  F46, C1 3.4.0 "Canvas", C3 4.4.0. The agent writes one HTML file, or a folder of pages, and opens
  it by path; its own edits land on the live boards; the operator's comments reach the session as
  one message; a draft is copied into the session folder's design folder on the operator's click;
  the operator switches between the designs of that folder with no turn.

  Scenario: A design file of two boards opens as a canvas showing both
    Given AugDeck is running
    And a session "alpha" is ready in "shop"
    And a design file "checkout.html" of two boards in "shop"
    When I ask "alpha" to open the design file "checkout.html" as the canvas "checkout" titled "Checkout"
    Then "alpha" shows the panel "Checkout"
    When I show the panel "checkout"
    Then the canvas shows the boards "Cart" and "Payment"

  Scenario: An edit by the agent lands on the live board without starting it over
    Given AugDeck is running
    And a session "alpha" is ready in "shop"
    And a design file "checkout.html" of two boards in "shop"
    When I ask "alpha" to open the design file "checkout.html" as the canvas "checkout" titled "Checkout"
    And I show the panel "checkout"
    And I click "Add" on the board "Cart" 2 times
    Then the board "Cart" shows "Items: 2"
    When I remember the board "Cart"
    And I ask "alpha" to replace "Your cart" with "Your basket" in the design file "checkout.html" with its Edit tool
    Then the board "Cart" shows "Your basket"
    And the board "Cart" shows "Items: 2"
    And the board "Cart" is the same one

  Scenario: My comments on the boards reach the session as one message
    Given AugDeck is running
    And a session "alpha" is ready in "shop"
    And a design file "checkout.html" of two boards in "shop"
    When I ask "alpha" to open the design file "checkout.html" as the canvas "checkout" titled "Checkout"
    And I tell "alpha" to answer my canvas comments with their capital words as its goal
    And I show the panel "checkout"
    And I comment "KIWI" on the button "Add" of the board "Cart"
    And I comment "MANGO" on the whole board "Payment"
    Then the canvas holds 2 comments
    When I send the canvas comments
    Then "alpha" took the comments as one turn
    And the fleet shows the goal "KIWI MANGO" for "alpha"
    And the canvas holds no comment

  @expand
  Scenario: Expanded, esc closes from inside a board and after a pan, and ends comments first
    F46 esc, F38. A press on the background leaves the focus in the canvas, not around the panel.
    Given AugDeck is running
    And a session "alpha" is ready in "shop"
    And a design file "checkout.html" of two boards in "shop"
    When I ask "alpha" to open the design file "checkout.html" as the canvas "checkout" titled "Checkout"
    And I expand the panel "checkout"
    And I click inside the board "Cart"
    And I press esc in the canvas
    Then the panel "checkout" is back in the dock
    When I expand the panel "checkout"
    And I drag the canvas background
    And I press esc in the canvas
    Then the panel "checkout" is back in the dock
    When I expand the panel "checkout"
    And I turn comments on in the canvas
    And I drag the canvas background
    And I press esc in the canvas
    Then comments are off in the canvas
    And the panel "checkout" is expanded
    When I press esc in the canvas
    Then the panel "checkout" is back in the dock

  Scenario: Saving a draft copies it into the session folder's design folder
    Given AugDeck is running
    And a project folder "sketches"
    And a session "alpha" is ready in "shop"
    And a design file "checkout.html" of two boards in "sketches"
    When I ask "alpha" to open the design file "checkout.html" as the canvas "checkout" titled "Checkout"
    And I show the panel "checkout"
    And I save the canvas to the project
    Then the canvas says it was saved to "design/checkout.html"
    And the file "design/checkout.html" in "shop" holds the design file "checkout.html"

  Scenario: A design folder opens as rows of boards and follows the agent's edits of a page and its stylesheet
    F46 section 6, C3 "Design folder", "Stylesheets by link".
    Given AugDeck is running
    And a session "alpha" is ready in "shop"
    And a design folder "checkout" of two pages and a section in "shop"
    When I ask "alpha" to open the design folder "checkout" as the canvas "checkout" titled "Checkout"
    And I show the panel "checkout"
    Then the canvas shows the boards "Cart" and "Payment" in a row, and "Declined" in a row below headed "errors"
    When I click "Add" on the board "Cart" 2 times
    Then the board "Cart" shows "Items: 2"
    When I remember the board "Cart"
    And I remember the board "Payment"
    And I ask "alpha" to replace "Your cart" with "Your basket" in the design file "checkout/01-cart.html" with its Edit tool
    Then the board "Cart" shows "Your basket"
    And the board "Cart" shows "Items: 2"
    And the board "Cart" is the same one
    And the board "Payment" is the same one
    When I click the link "Pay" on the board "Cart"
    Then the canvas view is on the board "Payment"
    When I ask "alpha" to replace "rgb(0, 0, 255)" with "rgb(255, 0, 0)" in the design stylesheet "checkout/kit.css" with its Edit tool
    Then the headings of the board "Cart" are drawn in "rgb(255, 0, 0)"
    And the board "Cart" shows "Items: 2"
    And the board "Cart" is the same one

  Scenario: I open another design of the session folder from the Designs menu, and the session takes no turn
    F46 section 6, C1 `canvas.list` and `canvas.open`.
    Given AugDeck is running
    And a session "alpha" is ready in "shop"
    And a design folder "design/checkout" of two pages and a section in "shop"
    And a design file "design/onboarding.html" of two boards in "shop"
    When I ask "alpha" to open the design folder "design/checkout" as the canvas "checkout" titled "Checkout"
    And I show the panel "checkout"
    And I open the design "onboarding.html" from the Designs menu
    Then the panel titled "onboarding.html" is in front
    And the canvas shows the boards "Cart" and "Payment"
    And "alpha" took no turn since the click

  Scenario: My comment on a page names it, and a draft folder is saved with its pages, stylesheet and notes
    F46 acceptance 16 and 17, C1 "Canvas" page form and folder save.
    Given AugDeck is running
    And a project folder "sketches"
    And a session "alpha" is ready in "shop"
    And a design folder "checkout" of two pages and a section in "sketches"
    When I ask "alpha" to open the design folder "checkout" as the canvas "checkout" titled "Checkout"
    And I tell "alpha" to answer my canvas comments with the heading of the first as its goal
    And I show the panel "checkout"
    And I comment "KIWI" on the whole board "Payment"
    And I send the canvas comments
    Then "alpha" took the comments as one turn
    And the fleet shows the goal "page 02-pay.html whole page" for "alpha"
    When I save the canvas to the project
    Then the canvas says it was saved to "design/checkout"
    And the folder "design/checkout" in "shop" holds the design folder "checkout"
