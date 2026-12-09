require "test_helper"

class KeysTest < ActiveSupport::TestCase
  setup { @keys = Keys.new(TEST_SECRET) }

  test "the session cookie carries the identity and name, and expires" do
    value = @keys.session_value("interviewer-00000000-0000-0000-0000-000000000001", "Zoë", now: 1_000)
    assert_equal({ "id" => "interviewer-00000000-0000-0000-0000-000000000001", "name" => "Zoë" }, @keys.interviewer_of(value, now: 1_000))
    assert_nil @keys.interviewer_of(value, now: 1_000 + Keys::SESSION.to_i + 1)
    assert_nil Keys.new("#{TEST_SECRET}x").interviewer_of(value, now: 1_000)
    assert_nil @keys.interviewer_of(value.sub("interviewer-0", "interviewer-1"), now: 1_000)
  end

  test "the candidate key belongs to one interview" do
    assert @keys.candidate_key?("0123456789", @keys.candidate_key("0123456789"))
    assert_not @keys.candidate_key?("0123456780", @keys.candidate_key("0123456789"))
    assert_not @keys.candidate_key?("0123456789", nil)
  end
end
