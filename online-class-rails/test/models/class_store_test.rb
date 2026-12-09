require "test_helper"

class ClassStoreTest < ActiveSupport::TestCase
  setup { @classes = ClassStore.new(ActiveSupport::Cache::MemoryStore.new) }

  test "codes use letters and digits that are hard to mix up" do
    20.times { assert ClassStore.code?(ClassStore.new_code) }
    refute ClassStore.code?("ABCDE0")
    refute ClassStore.code?("abcdef")
  end

  test "names are cleaned" do
    assert_equal "Ada Lovelace", ClassStore.clean_name(" Ada​ \n Lovelace ")
    assert_equal "", ClassStore.clean_name("\u0007")
    assert_equal "", ClassStore.clean_name(42)
    assert_equal 40, ClassStore.clean_name("x" * 100).length
  end

  test "a class has a room, students and who may speak, and ending it forgets them" do
    code = @classes.create
    assert_match(/\Aclass-\h{8}-/, @classes.get(code)["room"])
    identity = @classes.add_student(code)
    assert @classes.student?(code, identity)
    refute @classes.allowed?(code, identity)
    @classes.set_allowed(code, identity, true)
    assert @classes.allowed?(code, identity)
    @classes.set_allowed(code, identity, false)
    refute @classes.allowed?(code, identity)
    @classes.finish(code)
    assert_nil @classes.get(code)
    refute @classes.student?(code, identity)
    assert_nil @classes.add_student(code)
  end

  test "a class ends by itself after six hours" do
    code = @classes.create
    travel(ClassStore::CLASS_TTL + 1.second) { assert_nil @classes.get(code) }
  end

  test "sessions are found only by their own id" do
    id = @classes.start_session(role: "student", code: "ABCDEF", identity: "s-1", name: "Ada")
    assert_equal "Ada", @classes.session(id)["name"]
    assert_nil @classes.session("not-a-uuid")
    assert_nil @classes.session(SecureRandom.uuid)
    @classes.end_session(id)
    assert_nil @classes.session(id)
  end
end
