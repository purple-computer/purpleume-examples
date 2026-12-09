require "test_helper"

class MatchmakerTest < ActiveSupport::TestCase
  setup { @mm = Matchmaker.new(ActiveSupport::Cache::MemoryStore.new) }

  test "the first person waits, the second is paired with them, both see the same room" do
    assert_equal :waiting, @mm.match("a", "")[:status]
    b = @mm.match("b", "")
    assert_equal [:matched, "a"], [b[:status], b[:peer]]
    a = @mm.match("a", "")
    assert_equal [:matched, "b", b[:room]], [a[:status], a[:peer], a[:room]]
    assert_match(/\Arandom-\h{8}-/, a[:room])
  end

  test "four people make two pairs in the order they came" do
    %w[a b c d].each { |id| @mm.match(id, "") }
    rooms = %w[a b c d].map { |id| @mm.match(id, "")[:room] }
    assert_equal rooms[0], rooms[1]
    assert_equal rooms[2], rooms[3]
    refute_equal rooms[0], rooms[2]
  end

  test "after Next the two are not paired again at once, but each meets someone new" do
    @mm.match("a", "")
    @mm.match("b", "")
    @mm.leave("a")
    @mm.leave("b")
    assert_equal :waiting, @mm.match("a", "")[:status]
    assert_equal :waiting, @mm.match("b", "")[:status]
    assert_equal "a", @mm.match("c", "")[:peer]
  end

  test "the same two can meet again once the recent window is over" do
    @mm.match("a", "")
    @mm.match("b", "")
    @mm.leave("a")
    @mm.leave("b")
    travel(Matchmaker::RECENT + 1.second) do
      @mm.match("a", "")
      assert_equal "a", @mm.match("b", "")[:peer]
    end
  end

  test "someone who stopped asking is not paired: they closed the page" do
    @mm.match("a", "")
    travel(Matchmaker::WAITING_TTL + 1.second) { assert_equal :waiting, @mm.match("b", "")[:status] }
  end

  test "a banned identity or IP address is refused, and the ban ends" do
    @mm.ban("a", "203.0.113.9")
    assert_equal :banned, @mm.match("a", "")[:status]
    assert_equal :banned, @mm.match("z", "203.0.113.9")[:status]
    travel(Matchmaker::BAN + 1.second) { assert_equal :waiting, @mm.match("a", "")[:status] }
  end

  test "an unknown IP address is never banned for everyone" do
    @mm.ban("a", "")
    assert_equal :waiting, @mm.match("b", "")[:status]
  end

  test "while another request holds the queue, a match waits for it and then gives up" do
    cache = ActiveSupport::Cache::MemoryStore.new
    cache.write("lock", "someone else", expires_in: 1.minute)
    mm = Matchmaker.new(cache)
    stub_const_wait = Matchmaker::LOCK_WAIT
    started = Process.clock_gettime(Process::CLOCK_MONOTONIC)
    assert_raises(Matchmaker::Busy) { mm.match("a", "") }
    assert_operator Process.clock_gettime(Process::CLOCK_MONOTONIC) - started, :>=, stub_const_wait.to_f
  end

  test "loopback addresses are recognised" do
    assert Matchmaker.loopback?("127.0.0.1")
    assert Matchmaker.loopback?("::1")
    assert Matchmaker.loopback?("::ffff:127.0.0.1")
    refute Matchmaker.loopback?("203.0.113.9")
  end
end
