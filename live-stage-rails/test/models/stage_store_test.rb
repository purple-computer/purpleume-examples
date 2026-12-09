require "test_helper"

class StageStoreTest < ActiveSupport::TestCase
  setup { @store = StageStore.new(ActiveSupport::Cache::MemoryStore.new) }

  test "a new viewer is in the audience and keeps their name" do
    assert_equal %w[audience Ada], @store.touch("v-1", "Ada").values_at("state", "name")
    assert_equal "Ada", @store.touch("v-1")["name"]
  end

  test "hands go up and down, oldest first, and time out" do
    @store.set_hand("v-1", true)
    travel(1.second) { @store.set_hand("v-2", true) }
    assert_equal %w[v-1 v-2], @store.list[:hands].map { |v| v["id"] }
    @store.set_hand("v-1", false)
    assert_equal %w[v-2], @store.list[:hands].map { |v| v["id"] }
    travel((StageStore::HAND_TTL + 2).seconds) { assert_empty @store.list[:hands] }
  end

  test "bring on stage and send back" do
    assert_equal :not_raised, @store.bring("v-1", "v-1.stage-a")
    @store.set_hand("v-1", true)
    assert_equal :ok, @store.bring("v-1", "v-1.stage-a")
    assert_equal "stage", @store.touch("v-1")["state"]
    # Lowering the hand does not take a guest off the stage.
    assert_equal "stage", @store.set_hand("v-1", false)["state"]
    assert_equal "v-1.stage-a", @store.send_back("v-1")
    assert_nil @store.send_back("v-1")
    assert_equal "audience", @store.touch("v-1")["state"]
  end

  test "the stage takes three guests" do
    4.times { |i| @store.set_hand("v-#{i}", true) }
    3.times { |i| assert_equal :ok, @store.bring("v-#{i}", "s-#{i}") }
    assert_equal :full, @store.bring("v-3", "s-3")
  end

  test "each turn on stage has its own identity" do
    a = StageStore.new_stage_identity("v-1")
    assert_match(/\Av-1\.stage-\h{8}\z/, a)
    refute_equal a, StageStore.new_stage_identity("v-1")
  end
end
