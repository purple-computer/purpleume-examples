require "test_helper"

class PagesTest < ActionDispatch::IntegrationTest
  test "the pages and the health check answer" do
    get "/healthz"
    assert_response :ok
    get "/"
    assert_includes response.body, "/clinic"
    get "/clinic"
    assert_includes response.body, "Create a visit"
    get "/visit"
    assert_includes response.body, "waiting room"
  end

  test "the secret and the passcode are not in the pages" do
    ["/", "/clinic", "/visit"].each do |page|
      get page
      assert_not_includes response.body, ENV["PURPLEUME_API_SECRET"]
      assert_not_includes response.body, ENV["CLINICIAN_PASSCODE"]
    end
  end
end
