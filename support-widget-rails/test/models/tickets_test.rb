require "test_helper"

class TicketsTest < ActiveSupport::TestCase
  test "the queue keeps its order, and is full at MAX_WAITING" do
    tickets = Tickets.new
    ids = 3.times.map { |i| tickets.create(name: "v#{i}", page: "", origin: "o").first["id"] }
    assert_equal ids, tickets.waiting.map { |t| t["id"] }
    (Tickets::MAX_WAITING - 3).times { tickets.create(name: "x", page: "", origin: "o") }
    assert_nil tickets.create(name: "late", page: "", origin: "o")
  end

  test "the key is checked, and only its hash is kept" do
    tickets = Tickets.new
    ticket, key = tickets.create(name: "Ana", page: "", origin: "o")
    assert_not_includes ticket.values, key
    assert_equal ticket["id"], tickets.for_visitor(ticket["id"], key)["id"]
    assert_nil tickets.for_visitor(ticket["id"], "guess")
    assert_nil tickets.for_visitor("not-a-uuid", key)
  end
end
