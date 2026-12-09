require "test_helper"

class RecordingTest < ActionDispatch::IntegrationTest
  include InterviewHelpers

  setup { ENV["PURPLEUME_WEBHOOK_SECRET"] = TEST_WEBHOOK_SECRET }

  test "recording waits for consent, then asks the recorder" do
    ada = sign_in
    id, key = schedule(ada)
    assert_equal 409, as(ada, :post, "/api/interviews/#{id}/record").status
    assert_empty @recorder.requests

    as(nil, :post, "/api/interviews/#{id}/consent", { key: key, consent: true })
    res = as(ada, :post, "/api/interviews/#{id}/record")
    assert_equal [200, "starting"], [res.status, res.parsed_body["state"]]
    sent = @recorder.requests[0]
    assert_equal "http://recorder.test/record", sent[:url]
    assert_equal "Bearer #{RECORDER_SECRET}", sent[:headers]["authorization"]
    assert_equal "interview-#{id}", sent[:body]["room"]
    # A second press while it starts does not ask again.
    assert_equal "starting", as(ada, :post, "/api/interviews/#{id}/record").parsed_body["state"]
    assert_equal 1, @recorder.requests.size
  end

  test "a recorder that does not answer is reported" do
    ada, id = consented
    @recorder.answer(401, "nope")
    res = as(ada, :post, "/api/interviews/#{id}/record")
    assert_equal [502, "the recorder did not start: the recorder answered 401: nope"], [res.status, res.parsed_body["error"]]
    assert_equal "failed", stored(id)["recording"]["state"]
  end

  test "without the recorder settings recording says what to set" do
    ENV["RECORDER_SECRET"] = "short"
    ada, id = consented
    assert_equal 500, as(ada, :post, "/api/interviews/#{id}/record").status
    assert_equal false, as(ada, :get, "/api/interviews/#{id}").parsed_body["recorderReady"]
  end

  test "the recorder's report needs its secret and lists the files" do
    ada, id = consented
    report = { room: "interview-#{id}", files: ["candidate-camera.mkv", "candidate-microphone.mkv"] }
    auth = { "Authorization" => "Bearer #{RECORDER_SECRET}" }
    assert_equal 401, as(nil, :post, "/api/recordings", report).status
    assert_equal 401, as(nil, :post, "/api/recordings", report, { "Authorization" => "Bearer wrong secret here" }).status
    assert_equal 400, as(nil, :post, "/api/recordings", { room: "interview-#{id}", files: ["../etc/passwd"] }, auth).status
    assert_equal 404, as(nil, :post, "/api/recordings", { room: "interview-ffffffffff", files: [] }, auth).status
    assert_equal 200, as(nil, :post, "/api/recordings", report, auth).status
    assert_equal({ "state" => "done", "files" => report[:files] }, stored(id)["recording"])
    assert_equal report[:files], as(ada, :get, "/api/interviews/#{id}/summary").parsed_body.dig("recording", "files")

    assert_equal 200, as(nil, :post, "/api/recordings", { room: "interview-#{id}", files: [], error: "disk full" }, auth).status
    assert_equal({ "state" => "failed", "files" => [], "error" => "disk full" }, stored(id)["recording"])
  end

  test "remove takes someone else out without a ban" do
    ada = sign_in
    id, = schedule(ada)
    assert_equal 200, as(ada, :post, "/api/interviews/#{id}/remove", { identity: "candidate-#{id}" }).status
    assert_equal "DELETE", @purpleume.requests[0][:method]
    assert_equal "https://api.purpleume.com/v1/rooms/interview-#{id}/participants/candidate-#{id}", @purpleume.requests[0][:url]

    me = as(ada, :get, "/api/session").parsed_body["id"]
    [me, "recorder", "bad identity", ""].each do |bad|
      assert_equal 400, as(ada, :post, "/api/interviews/#{id}/remove", { identity: bad }).status, bad
    end
    assert_equal 401, as(nil, :post, "/api/interviews/#{id}/remove", { identity: "candidate-#{id}" }).status
    assert_equal 1, @purpleume.requests.size

    @purpleume.answer(404, '{"error":{"code":"not_found","message":"not in the room"}}')
    assert_equal 404, as(ada, :post, "/api/interviews/#{id}/remove", { identity: "candidate-#{id}" }).status
  end

  test "the webhook marks the recorder joined and the interview finished, once" do
    ada, id = consented
    assert_equal 200, as(ada, :post, "/api/interviews/#{id}/record").status

    joined = { id: "evt_1", type: "participant.joined", created: Time.now.to_i, data: { room: { name: "interview-#{id}" }, participant: { identity: "recorder" } } }
    assert_equal "recorder joined", deliver(joined).parsed_body["note"]
    assert_equal "recording", stored(id)["recording"]["state"]

    finished = { id: "evt_2", type: "room.finished", created: 1_800_000_000, data: { room: { name: "interview-#{id}" } } }
    assert_equal "finished", deliver(finished).parsed_body["note"]
    assert_equal 1_800_000_000_000, stored(id)["finished_at"]
    # No more tokens for it.
    assert_equal 410, token_for(ada, id).status
    # A repeat delivery is applied once.
    assert_equal "duplicate", deliver(finished).parsed_body["note"]
  end

  test "a wrong signature changes nothing" do
    id, = schedule(sign_in)
    finished = { id: "evt_3", type: "room.finished", created: Time.now.to_i, data: { room: { name: "interview-#{id}" } } }
    assert_equal 400, deliver(finished, "whsec_someone_else").status
    assert_equal 400, as(nil, :post, "/api/webhooks/purpleume", finished).status
    assert_nil stored(id)["finished_at"]
    assert_equal "ignored", deliver({ id: "evt_4", type: "something.new", data: {} }).parsed_body["note"]
  end

  test "without the signing secret webhooks are not accepted" do
    ENV["PURPLEUME_WEBHOOK_SECRET"] = ""
    assert_equal 500, deliver({ id: "evt_5", type: "room.finished", data: {} }).status
  end

  private

  def consented
    ada = sign_in
    id, key = schedule(ada)
    assert_equal 200, as(nil, :post, "/api/interviews/#{id}/consent", { key: key, consent: true }).status
    [ada, id]
  end

  # Delivers an event signed the way purpleUMe signs it.
  def deliver(event, secret = TEST_WEBHOOK_SECRET)
    body = event.to_json
    t = Time.now.to_i
    reset!
    post "/api/webhooks/purpleume", params: body, headers: { "Content-Type" => "application/json", "Purpleume-Signature" => "t=#{t},v1=#{Purpleume::Webhook.sign(secret, t, body)}" }
    response
  end
end
