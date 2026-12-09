require "test_helper"

class InterviewStoreTest < ActiveSupport::TestCase
  setup { @store = InterviewStore.new(Rails.cache) }

  test "an interview gets a room made by the server, and the newest is listed first" do
    a = @store.create("Grace", "Engineer")
    b = @store.create("Alan", "Analyst")
    assert_match(/\Ainterview-\h{10}\z/, a["room"])
    assert_equal [b["id"], a["id"]], @store.list.map { |i| i["id"] }
    assert_equal a, @store.of_room(a["room"])
    assert_nil @store.of_room("interview-../x")
    assert_nil @store.get("../#{a["id"]}")
  end

  test "updates happen one at a time" do
    id = @store.create("Grace", "Engineer")["id"]
    8.times.map { |n|
      Thread.new { @store.update(id) { |i| i.merge("scorecards" => i["scorecards"].merge("interviewer-#{n}" => {})) } }
    }.each(&:join)
    assert_equal 8, @store.get(id)["scorecards"].size
  end

  test "text is trimmed, limited and without control characters" do
    assert_equal "Grace", InterviewStore.clean_text("  Grace ", 80)
    assert_nil InterviewStore.clean_text("", 80)
    assert_nil InterviewStore.clean_text("a" * 81, 80)
    assert_nil InterviewStore.clean_text("a\nb", 80)
    assert_nil InterviewStore.clean_text(5, 80)
  end
end
