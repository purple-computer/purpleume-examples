# frozen_string_literal: true

require "test_helper"

# The whole app in memory: signed deliveries in, attendance out.
class AppTest < Minitest::Test
  include Rack::Test::Methods

  SECRET = "whsec_test_0123456789abcdef"
  ROOM = { "sid" => "rm_01M9CSQJR85QVFWQM9YC24WCVS", "name" => "standup" }.freeze

  def setup
    @store = EventStore.new(":memory:")
    @queue = Thread::Queue.new
    WebhookApp.set :webhook_secret, SECRET
    WebhookApp.set :store, @store
    WebhookApp.set :queue, @queue
  end

  def app = WebhookApp

  def event(id, type, data, created: Time.now.to_i)
    JSON.generate("id" => id, "type" => type, "created" => created, "region" => "global",
                  "project" => "prj_01JCM4T8Z2Q0V7N3K5R9XB6DYE", "apiVersion" => "2026-11-15", "data" => data)
  end

  def person(identity, sid) = { "sid" => sid, "identity" => identity, "name" => identity.capitalize }

  def deliver(body, header: Signature.sign(body, SECRET))
    env = { "CONTENT_TYPE" => "application/json" }
    env["HTTP_PURPLEUME_SIGNATURE"] = header if header
    post "/webhooks/purpleume", body, env
    last_response
  end

  # Runs the worker on what is queued so far.
  def drain
    ids = []
    ids << @queue.pop until @queue.empty?
    ids.each { |id| @store.handle(id) }
    ids
  end

  def test_healthz
    get "/healthz"
    assert_equal 200, last_response.status
  end

  def test_no_secret_answers_500
    WebhookApp.set :webhook_secret, ""
    res = deliver(event("evt_1", "webhook.test", { "message" => "hi" }))
    assert_equal [500, "not configured"], [res.status, res.body]
  end

  def test_a_signed_event_once_even_when_delivered_twice
    body = event("evt_1", "webhook.test", { "message" => "hi" })
    assert_equal [200, "ok"], [deliver(body).status, last_response.body]
    assert_equal [200, "duplicate"], [deliver(body).status, last_response.body]
    assert_equal ["evt_1"], drain
  end

  def test_forged_unsigned_old_or_changed_deliveries_are_refused_and_not_recorded
    body = event("evt_2", "webhook.test", { "message" => "hi" })
    assert_equal 400, deliver(body, header: Signature.sign(body, "whsec_forged")).status
    assert_equal 400, deliver(body, header: nil).status
    assert_equal 400, deliver(body, header: Signature.sign(body, SECRET, t: Time.now.to_i - 3600)).status
    assert_equal 400, deliver(body.sub("hi", "hello"), header: Signature.sign(body, SECRET)).status
    assert_empty drain
    # The genuine one is still accepted afterwards: nothing was recorded.
    assert_equal "ok", deliver(body).body
  end

  def test_an_unknown_type_is_accepted
    assert_equal 200, deliver(event("evt_3", "something.new", { "x" => 1 })).status
    assert_equal ["evt_3"], drain
  end

  def test_a_signed_body_that_is_not_an_event_is_400
    res = deliver("[1,2]")
    assert_equal [400, "not an event"], [res.status, res.body]
  end

  def test_a_large_body_is_refused
    assert_equal 413, deliver(event("evt_4", "webhook.test", { "message" => "x" * 70_000 })).status
  end

  def test_attendance_from_events_in_any_order
    t = Time.now.to_i
    ann = person("ann", "pa_ann")
    bob = person("bob", "pa_bob")
    [
      event("evt_10", "room.started", { "room" => ROOM }, created: t),
      # Bob's left arrives before his joined.
      event("evt_13", "participant.left", { "room" => ROOM, "participant" => bob, "reason" => "left", "durationSeconds" => 30 }, created: t + 31),
      event("evt_11", "participant.joined", { "room" => ROOM, "participant" => ann }, created: t),
      event("evt_12", "participant.joined", { "room" => ROOM, "participant" => bob }, created: t + 1),
      event("evt_14", "room.finished", { "room" => ROOM, "usage" => { "participantMinutes" => 2 } }, created: t + 60)
    ].each { |body| assert_equal 200, deliver(body).status }
    drain

    rows = @store.attendance("standup")
    assert_equal %w[ann bob], rows.map { |r| r["identity"] }
    assert_nil rows[0]["left_at"]
    assert_equal [t + 1, t + 31, "left", 30], rows[1].values_at("joined", "left_at", "reason", "duration_seconds")
    assert_equal [[t, t + 60, 2]], @store.room_sessions("standup").map { |r| r.values_at("started", "finished", "participant_minutes") }
  end

  def test_unhandled_events_are_found_again_after_a_restart
    deliver(event("evt_30", "room.started", { "room" => ROOM }))
    # The process stopped before the worker ran.
    assert_equal ["evt_30"], @store.unhandled
    assert_equal "room.started", @store.handle("evt_30")
    assert_empty @store.unhandled
    assert_nil @store.handle("evt_30")
  end

  def test_catch_up_reads_every_page_and_queues_only_what_was_missed
    t = 1_796_799_712
    first = event("evt_40", "room.started", { "room" => ROOM }, created: t)
    second = event("evt_41", "participant.joined", { "room" => ROOM, "participant" => person("ann", "pa_ann") }, created: t + 1)
    deliver(first.sub(/"created":\d+/, "\"created\":#{Time.now.to_i}")) # delivered by the webhook already
    drain

    calls = []
    standin = lambda do |base, secret, since, &blk|
      calls << [base, secret, since]
      blk.call({ "data" => [JSON.parse(first)], "nextCursor" => "c2" })
      blk.call({ "data" => [JSON.parse(second)], "nextCursor" => nil })
    end
    listed, fresh = CatchUp.run(@store, @queue, since: t - 60, base: "http://api.test", secret: "pum_sk_x", source: standin)
    assert_equal [2, 1], [listed, fresh]
    assert_equal [["http://api.test", "pum_sk_x", t - 60]], calls
    assert_equal ["evt_41"], drain
    assert_equal ["ann"], @store.attendance("standup").map { |r| r["identity"] }
  end
end
