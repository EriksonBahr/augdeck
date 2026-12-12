@security
Feature: AugDeck only answers pages it served itself
  C1 2.6.0, SECURITY.md. The daemon listens on loopback, and a web page the operator happens to
  have open elsewhere must not drive it: a foreign Origin or Host is refused on every route.

  @no-agent @smoke
  Scenario: The daemon is healthy and serves its own page
    Given AugDeck is running
    Then the daemon answers its health check
    And the page shows AugDeck connected with 0 sessions
    And a bus connection from AugDeck's own page is accepted

  @no-agent
  Scenario Outline: A page from another origin is refused over HTTP and on the bus
    Given AugDeck is running
    Then a page from "<origin>" is refused
    And a bus connection from "<origin>" is refused

    Examples:
      | origin                    |
      | https://example.com       |
      | http://localhost.evil.test |
      | null                      |
      | http://127.0.0.1.evil.test |

  @no-agent
  Scenario: A request that names another host is refused, as a rebinding attack would
    Given AugDeck is running
    Then a request naming the host "evil.test" is refused
    And a bus connection naming the host "evil.test" is refused
