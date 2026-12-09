require "test_helper"

class InterviewTest < ActionDispatch::IntegrationTest
  include InterviewHelpers

  test "healthz and the pages" do
    assert_equal 200, as(nil, :get, "/healthz").status
    assert_includes as(nil, :get, "/").body, "Interviewer passcode"
    assert_includes as(nil, :get, "/i/0123456789").body, "I agree to this interview being recorded"
    # The interviewers' pages need the session.
    as(nil, :get, "/interview/0123456789")
    assert_redirected_to "/"
    assert_includes as(sign_in, :get, "/interview/0123456789").body, "Panel chat"
    # The secrets are not in the pages.
    ["/", "/i/0123456789"].each { |page| assert_not_includes as(nil, :get, page).body, TEST_SECRET }
  end

  test "sign-in needs the passcode and a name" do
    assert_equal 403, as(nil, :post, "/api/session", { name: "Ada", passcode: "wrong" }).status
    assert_equal 400, as(nil, :post, "/api/session", { name: "", passcode: PASSCODE }).status
    res = as(nil, :post, "/api/session", { name: "Ada", passcode: PASSCODE })
    assert_match(/httponly/i, Array(res.headers["Set-Cookie"]).join)
    assert_match(/samesite=lax/i, Array(res.headers["Set-Cookie"]).join)
    cookie = set_cookie(res)
    assert_equal "Ada", as(cookie, :get, "/api/session").parsed_body["name"]
    assert_equal 401, as(nil, :get, "/api/session").status
    assert_equal 401, as("#{cookie}x", :get, "/api/session").status
  end

  test "the passcode cannot be guessed quickly" do
    10.times { |i| assert_equal 403, as(nil, :post, "/api/session", { name: "Ada", passcode: "guess #{i}" }).status }
    assert_equal 429, as(nil, :post, "/api/session", { name: "Ada", passcode: PASSCODE }).status
  end

  test "without a long enough passcode nobody signs in" do
    ENV["INTERVIEWER_PASSCODE"] = "short"
    res = as(nil, :post, "/api/session", { name: "Ada", passcode: "short" })
    assert_equal 500, res.status
    assert_equal "Set INTERVIEWER_PASSCODE (12 or more characters) in .env (see .env.example).", res.parsed_body["error"]
  end

  test "without the API key secret the API says what to set" do
    ENV.delete("PURPLEUME_API_SECRET")
    res = as(nil, :get, "/api/session")
    assert_equal 500, res.status
    assert_equal "Set PURPLEUME_API_SECRET in .env (see .env.example).", res.parsed_body["error"]
  end

  test "scheduling and the list are for interviewers" do
    assert_equal 401, as(nil, :post, "/api/interviews", { candidateName: "Grace", position: "Engineer" }).status
    ada = sign_in
    assert_equal 400, as(ada, :post, "/api/interviews", { candidateName: "", position: "Engineer" }).status
    id, = schedule(ada)
    list = as(ada, :get, "/api/interviews").parsed_body
    assert_equal [id, "Grace"], [list[0]["id"], list[0]["candidateName"]]
    show = as(ada, :get, "/api/interviews/#{id}").parsed_body
    assert_equal true, show["recorderReady"]
    assert_equal InterviewStore::CRITERIA, show["criteria"]
  end

  test "two kinds of tokens with their own grants" do
    ada = sign_in("Ada")
    id, key = schedule(ada)

    res = token_for(ada, id)
    assert_equal "interviewer", res.parsed_body["role"]
    claims = claims_of(res.parsed_body["token"])
    assert_equal "interview-#{id}", claims["room"]
    assert_match(/\Ainterviewer-\h{8}-\h{4}-\h{4}-\h{4}-\h{12}\z/, claims["sub"])
    assert_equal "Ada", claims["name"]
    assert_equal 600, claims["exp"] - claims["iat"]
    assert_equal({ "publish" => true, "subscribe" => true, "sources" => %w[camera microphone], "message" => true }, claims["grants"])

    res = token_for(nil, id, { key: key })
    assert_equal "candidate", res.parsed_body["role"]
    claims = claims_of(res.parsed_body["token"])
    assert_equal "candidate-#{id}", claims["sub"]
    assert_equal "Grace", claims["name"]
    assert_equal '{"role":"candidate"}', claims["metadata"]
    assert_equal({ "publish" => true, "subscribe" => true, "sources" => %w[camera microphone], "message" => false }, claims["grants"])
  end

  test "no token without the session or the right key" do
    ada = sign_in
    id, key = schedule(ada)
    _, other_key = schedule(ada)
    assert_equal 403, token_for(nil, id).status
    assert_equal 403, token_for(nil, id, { key: other_key }).status
    assert_equal 403, token_for(nil, id, { key: "made-up" }).status
    assert_equal 404, token_for(nil, "ffffffffff", { key: key }).status
    # A key made with another API key opens nothing.
    assert_equal 403, token_for(nil, id, { key: Keys.new("#{TEST_SECRET}x").candidate_key(id) }).status
  end

  test "consent is stored once, with the candidate's key only" do
    id, key = schedule(sign_in)
    assert_equal 404, as(nil, :post, "/api/interviews/#{id}/consent", { key: "made-up", consent: true }).status
    assert_equal 400, as(nil, :post, "/api/interviews/#{id}/consent", { key: key, consent: "yes" }).status
    assert_equal 200, as(nil, :post, "/api/interviews/#{id}/consent", { key: key, consent: true }).status
    first = stored(id)["consent_at"]
    assert_kind_of Integer, first
    travel 1.minute
    assert_equal 200, as(nil, :post, "/api/interviews/#{id}/consent", { key: key, consent: true }).status
    assert_equal first, stored(id)["consent_at"]
  end

  test "each interviewer has a scorecard and the summary averages them" do
    ada = sign_in("Ada")
    bob = sign_in("Bob")
    id, key = schedule(ada)
    card = ->(who, scores, notes = "") { as(who, :put, "/api/interviews/#{id}/scorecard", { scores: scores, notes: notes }).status }

    assert_equal 200, card.call(ada, { "Communication" => 5, "Collaboration" => 4 })
    assert_equal 200, card.call(bob, { "Communication" => 4 }, "  Clear answers.  ")
    [{ "Communication" => 6 }, { "Communication" => 2.5 }, { "Charm" => 5 }, [3]].each do |bad|
      assert_equal 400, card.call(ada, bad), bad.inspect
    end
    assert_equal 400, card.call(ada, {}, "x" * 5001)
    assert_equal 401, card.call(nil, {})

    assert_equal 5, as(ada, :get, "/api/interviews/#{id}").parsed_body.dig("card", "scores", "Communication")
    summary = as(bob, :get, "/api/interviews/#{id}/summary").parsed_body
    assert_equal({ "average" => 4.5, "count" => 2 }, summary["totals"]["Communication"])
    assert_equal({ "average" => 4.0, "count" => 1 }, summary["totals"]["Collaboration"])
    assert_equal({ "average" => nil, "count" => 0 }, summary["totals"]["Role knowledge"])
    # Notes are kept as typed.
    assert_includes summary["cards"].map { |c| c["notes"] }, "  Clear answers.  "
    # The candidate's key reads no scores.
    assert_equal 401, as(nil, :get, "/api/interviews/#{id}/summary?key=#{key}").status
  end
end
