require "test_helper"

class BillingTest < ActiveSupport::TestCase
  T = 1_800_000_000_000 # a moment, in milliseconds

  def joined(who, sid, s) = Billing.presence_update("participant.joined", T / 1000 + s, sid, who)
  def left(who, sid, s, duration = nil) = Billing.presence_update("participant.left", T / 1000 + s, sid, who, duration)

  # Merges updates per sid, as the store does.
  def merge(*updates)
    updates.each_with_object({}) { |u, all| all[u[:sid]] = (all[u[:sid]] || {}).merge(u) }.values
  end

  test "time together is the overlap of the two" do
    p = merge(joined("reader", "r1", 0), joined("client", "c1", 20), left("client", "c1", 200), left("reader", "r1", 300))
    assert_equal 180, Billing.together_seconds(p, T + 1_000_000)
  end

  test "order and repeats do not change the result" do
    events = [joined("reader", "r1", 0), joined("client", "c1", 20), left("client", "c1", 200, 180), left("reader", "r1", 300, 300)]
    expected = Billing.together_seconds(merge(*events), T + 1_000_000)
    assert_equal expected, Billing.together_seconds(merge(*events.reverse), T + 1_000_000)
    assert_equal expected, Billing.together_seconds(merge(*events, *events), T + 1_000_000)
  end

  test "a left without its joined uses the duration" do
    p = merge(joined("reader", "r1", 0), left("client", "c1", 200, 100))
    assert_equal 100, Billing.together_seconds(p, T + 1_000_000)
  end

  test "two connections of the same person count once" do
    p = merge(joined("reader", "r1", 0), joined("client", "c1", 0), joined("client", "c2", 50),
              left("client", "c1", 100), left("client", "c2", 120), left("reader", "r1", 300))
    assert_equal 120, Billing.together_seconds(p, T + 1_000_000)
  end

  test "a connection still in the room counts until now" do
    p = merge(joined("reader", "r1", 0), joined("client", "c1", 10))
    assert_equal 50, Billing.together_seconds(p, T + 60_000)
  end

  test "minutes: free seconds, rounding and cap" do
    assert_equal 0, Billing.billable_minutes(29, 10)
    assert_equal 1, Billing.billable_minutes(30, 10)
    assert_equal 1, Billing.billable_minutes(60, 10)
    assert_equal 2, Billing.billable_minutes(61, 10)
    assert_equal 10, Billing.billable_minutes(3600, 10)
  end

  def reading(over = {})
    { status: "authorized", max_minutes: 10, price_per_minute: 150, authorized_at: T, ended_at: nil, billed_minutes: nil }.merge(over)
  end

  test "when a reading ends" do
    assert_equal({ kind: :none }, Billing.decide(reading, [], T + 60_000))
    assert_equal "no_show", Billing.decide(reading, [], T + Billing::NO_SHOW_MS)[:reason]

    both = merge(joined("reader", "r1", 0), joined("client", "c1", 0))
    assert_equal({ kind: :end, reason: "limit", close_room: true }, Billing.decide(reading, both, T + 600_000))

    gone = merge(joined("reader", "r1", 0), left("reader", "r1", 60))
    assert_equal({ kind: :none }, Billing.decide(reading, gone, T + 60_000 + Billing::EMPTY_END_MS - 1))
    assert_equal "empty", Billing.decide(reading, gone, T + 60_000 + Billing::EMPTY_END_MS)[:reason]

    alone = merge(joined("reader", "r1", 0))
    assert_equal "overtime", Billing.decide(reading, alone, T + 600_000 + Billing::OVERTIME_MS)[:reason]
  end

  test "when an ended reading is charged" do
    ended = reading(ended_at: T + 200_000)
    still_in = merge(joined("reader", "r1", 0), joined("client", "c1", 0), left("client", "c1", 200))
    # Waits for the reader's participant.left, at most SETTLE_WAIT_MS.
    assert_equal({ kind: :none }, Billing.decide(ended, still_in, T + 200_000 + 1000))
    assert_equal({ kind: :settle, minutes: 4, amount: 600 }, Billing.decide(ended, still_in, T + 200_000 + Billing::SETTLE_WAIT_MS))

    # Time after the end does not count.
    all = merge(*still_in, left("reader", "r1", 500))
    assert_equal({ kind: :settle, minutes: 4, amount: 600 }, Billing.decide(ended, all, T + 500_000))

    # Minutes decided before are kept.
    assert_equal({ kind: :settle, minutes: 2, amount: 300 }, Billing.decide(ended.merge(billed_minutes: 2), all, T + 500_000))
  end

  test "who may join" do
    assert_equal "not_authorized", Billing.join_decision(status: "pending", ended_at: nil)
    assert_equal "ok", Billing.join_decision(status: "authorized", ended_at: nil)
    assert_equal "ended", Billing.join_decision(status: "authorized", ended_at: 1)
    assert_equal "ended", Billing.join_decision(status: "charged", ended_at: 1)
  end

  test "the price setting" do
    assert_equal 150, Billing.parse_price("150")
    assert_kind_of String, Billing.parse_price("")
    assert_kind_of String, Billing.parse_price("1.5")
    assert_kind_of String, Billing.parse_price("0")
  end
end
