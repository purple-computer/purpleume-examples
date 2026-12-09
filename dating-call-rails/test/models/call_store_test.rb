require "test_helper"

class CallStoreTest < ActiveSupport::TestCase
  setup { @calls = CallStore.new(room_prefix: "call") }

  test "a call rings, is answered by the person called only, and ends" do
    call = @calls.start("alex", "sam")
    assert_equal Call::RINGING, call.state
    assert_match(/\Acall-[0-9a-f-]{36}\z/, call.id)
    assert_nil @calls.accept(call.id, "alex"), "the caller cannot answer"
    assert_equal Call::ACTIVE, @calls.accept(call.id, "sam").state
    assert_nil @calls.accept(call.id, "sam"), "only while it rings"
    ended = @calls.finish(call.id, "hung_up", "alex")
    assert_equal ["ended", "hung_up", "alex"], [ended.state, ended.reason, ended.ended_by]
    assert_equal "hung_up", @calls.finish(call.id, "lost", nil).reason, "an ended call stays as it ended"
  end

  test "busy while either person has a call that is not over" do
    call = @calls.start("alex", "sam")
    assert_equal :busy, @calls.start("sam", "alex")
    @calls.finish(call.id, "canceled", "alex")
    assert_kind_of Call, @calls.start("sam", "alex")
  end

  test "nobody answering for 30 seconds is a missed call" do
    call = @calls.start("alex", "sam")
    travel 15.seconds
    @calls.poll("alex")
    travel 14.seconds
    @calls.poll("alex")
    assert_equal Call::RINGING, @calls.get(call.id).state
    travel 2.seconds
    assert_equal "missed", @calls.get(call.id).reason
  end

  test "a caller who stops asking cancels the ringing" do
    call = @calls.start("alex", "sam")
    travel 21.seconds
    assert_equal "canceled", @calls.poll("sam").reason
    assert_equal call.id, @calls.poll("sam").id
  end

  test "a call where one person stops asking for 20 seconds is lost" do
    call = @calls.start("alex", "sam")
    @calls.accept(call.id, "sam")
    10.times do
      travel 3.seconds
      @calls.poll("alex")
      @calls.poll("sam")
    end
    assert_equal Call::ACTIVE, @calls.get(call.id).state
    travel 15.seconds
    @calls.poll("alex")
    travel 6.seconds
    assert_equal "lost", @calls.poll("alex").reason
  end

  test "blocks work both ways" do
    @calls.block("sam", "alex", 1.day)
    assert_equal :blocked, @calls.start("alex", "sam")
    assert_equal :blocked, @calls.start("sam", "alex")
  end

  test "once is true for the first delivery of an event id only" do
    assert @calls.once("evt_1")
    assert_not @calls.once("evt_1")
    @calls.forget("evt_1")
    assert @calls.once("evt_1")
  end

  test "two people calling each other at the same moment get one call" do
    results = 2.times.map { |i| Thread.new { i.zero? ? @calls.start("alex", "sam") : @calls.start("sam", "alex") } }.map(&:value)
    assert_equal 1, results.count { |r| r.is_a?(Call) }
    assert_equal [:busy], results.reject { |r| r.is_a?(Call) }
  end
end
