ENV["RAILS_ENV"] ||= "test"
require_relative "../config/environment"
require "rails/test_help"
require_relative "support/fake_stripe"

# One stand-in for Stripe for the whole run.
FAKE_STRIPE = FakeStripe.new
Stripe.api_base = FAKE_STRIPE.url
Stripe.max_network_retries = 0
Minitest.after_run { FAKE_STRIPE.stop }

# The purpleUMe REST client, replaced: remembers the rooms it was asked to close.
class FakePurpleume
  attr_reader :closed

  def initialize = @closed = []
  def close_room(room) = @closed << room
end

module ActiveSupport
  class TestCase
    include ActiveSupport::Testing::TimeHelpers

    setup do
      Rails.cache.clear
      Sweeper.rest_client = FakePurpleume.new
    end

    def fixture_json(name) = JSON.parse(File.read(file_fixture(name), encoding: "UTF-8"))
  end
end
