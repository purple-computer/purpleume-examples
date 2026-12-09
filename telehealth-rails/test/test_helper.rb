# Made-up settings: the secret of the SDK test vectors. Nothing here sends a
# request to purpleUMe.
ENV["PURPLEUME_API_SECRET"] = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
ENV["PURPLEUME_WEBHOOK_SECRET"] = "whsec_test_telehealth"
ENV["CLINICIAN_PASSCODE"] = "clinic passcode 123"
ENV["RAILS_ENV"] ||= "test"
require_relative "../config/environment"
require "rails/test_help"

# Stands in for purpleUMe's REST API and records what was asked. Give it an
# error to answer with.
class FakeApi
  attr_reader :requests

  def initialize(error = nil)
    @requests = []
    @error = error
  end

  def close_room(room)
    @requests << [:close, room]
    raise @error if @error
  end
end

module ActiveSupport
  class TestCase
    include ActiveSupport::Testing::TimeHelpers

    setup do
      Rails.cache.clear
      Purpleume.api = @api = FakeApi.new
    end

    # The claims of a token, without checking the signature.
    def claims_of(token)
      ::JSON.parse(Base64.urlsafe_decode64(token.split(".")[1]))
    end
  end
end

module ActionDispatch
  class IntegrationTest
    # A browser signed in as the clinician.
    def clinician
      @clinician ||= open_session.tap do |s|
        s.post "/api/clinic/session", params: { passcode: ENV["CLINICIAN_PASSCODE"] }, as: :json
      end
    end

    # Creates a visit as the clinician: its id and the patient's link.
    def create_visit(name = "Ana Silva")
      clinician.post "/api/clinic/visits", params: { patientName: name }, as: :json
      assert_equal 201, clinician.response.status
      clinician.response.parsed_body.values_at("id", "link")
    end

    # A new browser that opened the link: the patient.
    def open_link(link)
      open_session.tap do |s|
        s.get URI(link).path
        assert_equal 302, s.response.status
        assert_equal "/visit", URI(s.response.location).path
      end
    end

    # A visit with the patient admitted: its id, the room and the patient.
    def visit_in_progress
      id, link = create_visit
      patient = open_link(link)
      patient.post "/api/visit/wait", as: :json
      clinician.post "/api/clinic/visits/#{id}/admit", as: :json
      [id, claims_of(clinician.response.parsed_body["token"])["room"], patient]
    end
  end
end
