require "test_helper"

class AttendanceTest < ActiveSupport::TestCase
  test "events out of order are sorted, and a join and a leave at one second count zero" do
    a = Attendance.new
    assert a.record("e2", "left", "attendee-1", "", 160)
    assert a.record("e1", "joined", "attendee-1", "Ana", 100)
    assert a.record("e3", "left", "attendee-2", "Ben", 200)
    assert a.record("e4", "joined", "attendee-2", "Ben", 200)
    assert_not a.record("e1", "joined", "attendee-1", "Ana", 100)
    ana, ben = a.summary
    assert_equal({ identity: "attendee-1", name: "Ana", first_joined: 100, seconds: 60, present: false }, ana)
    assert_equal({ identity: "attendee-2", name: "Ben", first_joined: 200, seconds: 0, present: false }, ben)
  end

  test "a held lock makes a change wait, then give up" do
    Rails.cache.write(CacheLock::KEY, "someone", expires_in: 1.minute)
    assert_raises(CacheLock::Busy) { Stage.new.vote("x", "attendee-1") }
  end
end
