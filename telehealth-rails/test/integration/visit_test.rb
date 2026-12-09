require "test_helper"

class VisitTest < ActionDispatch::IntegrationTest
  test "the patient gets a token only after the clinician admits them" do
    id, link = create_visit
    assert_match %r{\Ahttp://www\.example\.com/v/[\w-]{32}\z}, link
    patient = open_link(link)

    patient.get "/api/visit"
    assert_equal({ "patientName" => "Ana Silva", "state" => "scheduled" }, patient.response.parsed_body)
    # Not admitted: no token, also not while waiting.
    patient.post "/api/visit/token", as: :json
    assert_equal 403, patient.response.status
    patient.post "/api/visit/wait", as: :json
    assert_equal "waiting", patient.response.parsed_body["state"]
    patient.post "/api/visit/token", as: :json
    assert_equal 403, patient.response.status
    clinician.get "/api/clinic/visits"
    assert_equal "waiting", clinician.response.parsed_body["visits"][0]["state"]

    clinician.post "/api/clinic/visits/#{id}/admit", as: :json
    c = claims_of(clinician.response.parsed_body["token"])
    patient.post "/api/visit/wait", as: :json
    assert_equal "admitted", patient.response.parsed_body["state"]
    patient.post "/api/visit/token", as: :json
    p = claims_of(patient.response.parsed_body["token"])

    assert_match(/\Avisit-/, p["room"])
    assert_equal p["room"], c["room"]
    assert_equal %w[patient Ana\ Silva], p.values_at("sub", "name")
    assert_equal "clinician", c["sub"]
    assert_equal({ "publish" => true, "subscribe" => true, "sources" => %w[camera microphone], "message" => true }, p["grants"])
    assert_equal 600, p["exp"] - p["iat"]
  end

  test "only a waiting patient can be admitted" do
    id, link = create_visit
    clinician.post "/api/clinic/visits/#{id}/admit", as: :json
    assert_equal 409, clinician.response.status

    patient = open_link(link)
    patient.post "/api/visit/wait", as: :json
    # The page stopped asking (the tab was closed): out of the waiting room.
    travel Visits::WAITING + 1.second do
      clinician.post "/api/clinic/visits/#{id}/admit", as: :json
      assert_equal 409, clinician.response.status
    end

    patient.post "/api/visit/wait", as: :json
    patient.post "/api/visit/leave", as: :json
    assert_equal 204, patient.response.status
    clinician.post "/api/clinic/visits/#{id}/admit", as: :json
    assert_equal 409, clinician.response.status
    clinician.post "/api/clinic/visits/00000000-0000-0000-0000-000000000000/admit", as: :json
    assert_equal 404, clinician.response.status
  end

  test "opening the link again ends the earlier session" do
    _, link = create_visit
    first = open_link(link)
    second = open_link(link)
    first.get "/api/visit"
    assert_equal 404, first.response.status
    second.get "/api/visit"
    assert_equal 200, second.response.status
    get "/api/visit"
    assert_response :not_found
    get "/v/not-a-key"
    assert_response :not_found
    assert_includes response.body, "Ask your clinic for a new one"
  end

  test "End visit closes the room and the link stops working" do
    id, room, patient = visit_in_progress

    clinician.post "/api/clinic/visits/#{id}/end", as: :json
    assert_equal 200, clinician.response.status
    assert_equal [[:close, room]], @api.requests

    patient.post "/api/visit/token", as: :json
    assert_equal 404, patient.response.status
    clinician.post "/api/clinic/visits/#{id}/token", as: :json
    assert_equal 409, clinician.response.status
    clinician.get "/api/clinic/visits"
    assert_equal "finished", clinician.response.parsed_body["visits"][0]["state"]
  end

  test "the finished visit's link does not open" do
    id, link = create_visit
    clinician.post "/api/clinic/visits/#{id}/end", as: :json
    get URI(link).path
    assert_response :not_found
  end

  test "ending a visit whose room is empty still finishes it" do
    Purpleume.api = @api = FakeApi.new(PurpleumeApi::Error.new(404, "not_found", "no such room"))
    id, = create_visit
    clinician.post "/api/clinic/visits/#{id}/end", as: :json
    assert_equal 200, clinician.response.status
    clinician.get "/api/clinic/visits"
    assert_equal "finished", clinician.response.parsed_body["visits"][0]["state"]
  end

  test "the JSON routes need the CSRF token" do
    # The tests turn the check off (config/environments/test.rb): here it is on.
    ActionController::Base.allow_forgery_protection = true
    post "/api/clinic/session", params: { passcode: ENV["CLINICIAN_PASSCODE"] }, as: :json
    assert_response :unprocessable_content
    post "/api/visit/wait", as: :json
    assert_response :unprocessable_content
  ensure
    ActionController::Base.allow_forgery_protection = false
  end
end
