require "test_helper"

class StageTest < ActionDispatch::IntegrationTest
  KEY = "attendee-0123456789ab:q1".freeze

  def question = { key: KEY, text: "What about pricing?", asker: "Ana" }

  test "a presenter approves once and the server sends it to the room" do
    mia = presenter
    mia.post "/api/stage", params: question, as: :json
    assert_equal 200, mia.response.status
    assert_equal true, mia.response.parsed_body["sent"]
    assert_equal 0, mia.response.parsed_body.dig("question", "votes")
    assert_equal 1, @api.requests.size
    sent = @api.requests[0]
    assert_equal ["webinar-test", "stage", nil], sent.values_at(:room, :topic, :to)
    assert_equal "What about pricing?", sent[:payload]["text"]
    assert_match(/\Apresenter-/, sent[:payload]["approvedBy"])

    # A second approval (another presenter) sends nothing.
    leo = presenter("Leo")
    leo.post "/api/stage", params: question, as: :json
    assert_equal false, leo.response.parsed_body["sent"]
    assert_equal 1, @api.requests.size

    ana = attendee
    ana.get "/api/stage"
    assert_equal KEY, ana.response.parsed_body.dig("questions", 0, "key")
  end

  test "only presenters approve and keys are checked" do
    ana = attendee
    ana.post "/api/stage", params: question, as: :json
    assert_equal 403, ana.response.status
    post "/api/stage", params: question, as: :json
    assert_response :unauthorized
    mia = presenter
    ["presenter-x:q1", "attendee-1:", "nope", ""].each do |key|
      mia.post "/api/stage", params: { key:, text: "x" }, as: :json
      assert_equal 422, mia.response.status
    end
    mia.post "/api/stage", params: { key: "attendee-1:q", text: "   " }, as: :json
    assert_equal 422, mia.response.status
    assert_empty @api.requests
  end

  test "one upvote per identity" do
    presenter.post "/api/stage", params: question, as: :json
    ana = attendee("Ana")
    ben = attendee("Ben")
    ana.post "/api/vote", params: { key: KEY }, as: :json
    assert_equal 1, ana.response.parsed_body["votes"]
    ana.post "/api/vote", params: { key: KEY }, as: :json
    assert_equal 409, ana.response.status
    ben.post "/api/vote", params: { key: KEY }, as: :json
    assert_equal 2, ben.response.parsed_body["votes"]
    ben.post "/api/vote", params: { key: "attendee-0123456789ab:nope" }, as: :json
    assert_equal 404, ben.response.status

    last = @api.requests.last
    assert_equal "votes", last[:topic]
    assert_equal({ "key" => KEY, "votes" => 2 }, last[:payload])
    ana.get "/api/stage"
    assert_equal 2, ana.response.parsed_body.dig("questions", 0, "votes")
  end

  test "a room that is not open keeps the stage" do
    Purpleume.api = @api = FakeApi.new(PurpleumeApi::Error.new(404, "not_found", "room not found"))
    mia = presenter
    mia.post "/api/stage", params: question, as: :json
    assert_equal 200, mia.response.status
    assert_equal true, mia.response.parsed_body["sent"]
    mia.get "/api/stage"
    assert_equal 1, mia.response.parsed_body["questions"].size
  end

  test "another error of the REST API is not hidden" do
    Purpleume.api = @api = FakeApi.new(PurpleumeApi::Error.new(401, "unauthorized", "bad key"))
    mia = presenter
    assert_raises(PurpleumeApi::Error) { mia.post "/api/stage", params: question, as: :json }
  end
end
