require "test_helper"

class VisitsTest < ActiveSupport::TestCase
  setup { @visits = Visits.new }

  test "the link key is not kept, only its hash" do
    visit, key = @visits.create("Ana")
    assert_match(/\A[\w-]{32}\z/, key)
    assert_nil Rails.cache.read("th:k:#{key}")
    assert_match(/\Avisit-/, visit.room)
    assert_equal visit.id, @visits.find_by_room(visit.room).id
  end

  test "a patient session from an earlier opening does not count" do
    _, key = @visits.create("Ana")
    first = @visits.open_link(key)
    second = @visits.open_link(key)
    assert_nil @visits.for_patient(first)
    assert @visits.for_patient(second)
    assert_nil @visits.for_patient("#{second}x")
    assert_nil @visits.for_patient(nil)
  end

  test "a held lock makes a change wait, then give up" do
    Rails.cache.write(Visits::LOCK, "someone", expires_in: 1.minute)
    assert_raises(Visits::Busy) { @visits.create("Ana") }
  end

  test "an id that is not a UUID is not looked up" do
    assert_nil @visits.find("../th:lock")
  end
end
