require "test_helper"

class MeetingTest < ActiveSupport::TestCase
  test "an id this server made names its room" do
    meeting = Meeting.create(SECRET)
    assert_match(/\A[a-km-np-z2-9]{10}-[0-9a-f]{12}\z/, meeting.id)
    assert_equal "meet-#{meeting.id[0, 10]}", meeting.room
    assert_equal meeting.room, Meeting.find(SECRET, meeting.id).room
  end

  test "a changed, made-up or foreign id names no room" do
    id = Meeting.create(SECRET).id
    changed = id.sub(/\A./) { |c| c == "a" ? "b" : "a" }
    assert_nil Meeting.find(SECRET, changed)
    assert_nil Meeting.find(SECRET, "abcdefghij-000000000000")
    assert_nil Meeting.find(SECRET, nil)
    assert_nil Meeting.find(SECRET, "#{id}x")
    # Made with another API key.
    other = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_#{"B" * 43}"
    assert_nil Meeting.find(other, id)
  end

  test "ROOM_PREFIX replaces meet in the room name" do
    ENV["ROOM_PREFIX"] = "e2e-team"
    meeting = Meeting.create(SECRET)
    assert_equal "e2e-team-#{meeting.id[0, 10]}", Meeting.find(SECRET, meeting.id).room
    ENV["ROOM_PREFIX"] = "Not Valid"
    assert_raises(ArgumentError) { Meeting.create(SECRET) }
  ensure
    ENV.delete("ROOM_PREFIX")
  end

  test "names lose control characters and are cut at 40" do
    assert_equal "Aiko", Meeting.clean_name("  Ai\u0000ko​ ")
    assert_equal 40, Meeting.clean_name("x" * 100).length
    assert_equal "", Meeting.clean_name(nil)
    assert_equal "", Meeting.clean_name("   ")
  end
end
