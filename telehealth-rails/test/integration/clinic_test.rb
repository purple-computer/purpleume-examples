require "test_helper"

class ClinicTest < ActionDispatch::IntegrationTest
  test "the passcode signs the clinician in" do
    post "/api/clinic/session", params: { passcode: "not the passcode" }, as: :json
    assert_response :unauthorized
    post "/api/clinic/session", params: { passcode: ENV["CLINICIAN_PASSCODE"] }, as: :json
    assert_response :ok
    assert response.parsed_body["csrfToken"].present?
    get "/api/clinic/session"
    assert_equal({ "signedIn" => true }, response.parsed_body)
    delete "/api/clinic/session"
    get "/api/clinic/session"
    assert_equal({ "signedIn" => false }, response.parsed_body)
  end

  test "the clinic routes need the sign-in" do
    id = "00000000-0000-0000-0000-000000000000"
    get "/api/clinic/visits"
    assert_response :unauthorized
    post "/api/clinic/visits", params: { patientName: "Ana" }, as: :json
    assert_response :unauthorized
    post "/api/clinic/visits/#{id}/admit", as: :json
    assert_response :unauthorized
    post "/api/clinic/visits/#{id}/token", as: :json
    assert_response :unauthorized
    post "/api/clinic/visits/#{id}/end", as: :json
    assert_response :unauthorized
  end

  test "a short passcode is refused with what to do" do
    passcode = ENV["CLINICIAN_PASSCODE"]
    ENV["CLINICIAN_PASSCODE"] = "short"
    get "/api/clinic/session"
    assert_response :internal_server_error
    assert_equal "Set CLINICIAN_PASSCODE to at least 12 characters in .env (see .env.example).", response.parsed_body["error"]
  ensure
    ENV["CLINICIAN_PASSCODE"] = passcode
  end

  test "sign-in attempts are limited" do
    10.times do
      post "/api/clinic/session", params: { passcode: "wrong" }, as: :json
      assert_response :unauthorized
    end
    post "/api/clinic/session", params: { passcode: ENV["CLINICIAN_PASSCODE"] }, as: :json
    assert_response :too_many_requests
  end

  test "a visit needs a patient name" do
    clinician.post "/api/clinic/visits", params: { patientName: "" }, as: :json
    assert_equal 422, clinician.response.status
    clinician.post "/api/clinic/visits", params: { patientName: "x" * 61 }, as: :json
    assert_equal 422, clinician.response.status
  end
end
