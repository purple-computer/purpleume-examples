require "test_helper"
require "rake"

class TokenTest < ActionDispatch::IntegrationTest
  include ConsultationHelpers

  test "tokens only for a paid booking, from five minutes before the start" do
    pending_booking, pending_client, = book(publish(3))
    res = as(client_cookie(pending_client), :post, "/api/bookings/#{pending_booking}/token?as=client")
    assert_equal [403, "not_paid"], [res.status, res.parsed_body["error"]]

    booking, client = paid(60)
    res = as(client_cookie(client), :post, "/api/bookings/#{booking}/token?as=client")
    assert_equal [403, "too_early"], [res.status, res.parsed_body["error"]]

    travel 56.minutes
    res = as(client_cookie(client), :post, "/api/bookings/#{booking}/token?as=client")
    assert_equal 200, res.status
    claims = claims_of(res.parsed_body["token"])
    assert claims["room"].start_with?("consultation-")
    assert_equal "client", claims["sub"]
    assert_equal "Kim", claims["name"]
    assert_equal({ "publish" => true, "subscribe" => true, "sources" => %w[camera microphone] }, claims["grants"])
    assert_equal true, claims["moderation"]
    assert_equal Rules::TOKEN_TTL_SECONDS, claims["exp"] - claims["iat"]

    consultant = claims_of(as(consultant_cookie, :post, "/api/bookings/#{booking}/token?as=consultant").parsed_body["token"])
    assert_equal claims["room"], consultant["room"]
    assert_equal "consultant", consultant["sub"]
    # Someone else's browser gets nothing.
    assert_equal 404, as(client_cookie("c-00000000-0000-0000-0000-000000000000"), :post, "/api/bookings/#{booking}/token?as=client").status
  end

  test "the token never outlives the slot" do
    booking, client = paid(10)
    # 10 + 30 minutes: 3 minutes before the end the token lasts 3 minutes.
    travel 37.minutes
    claims = claims_of(as(client_cookie(client), :post, "/api/bookings/#{booking}/token?as=client").parsed_body["token"])
    assert_operator claims["exp"] - claims["iat"], :<=, 180
    travel 150.seconds
    res = as(client_cookie(client), :post, "/api/bookings/#{booking}/token?as=client")
    assert_equal [409, "ended"], [res.status, res.parsed_body["error"]]
  end

  test "the rooms of ended consultations are closed once" do
    booking, = paid(10)
    travel 10.minutes
    room = claims_of(as(consultant_cookie, :post, "/api/bookings/#{booking}/token?as=consultant").parsed_body["token"])["room"]

    assert_equal 0, close_ended
    travel 31.minutes
    assert_equal 1, close_ended
    assert_equal "DELETE", @purpleume.requests[0][:method]
    assert_equal "https://api.purpleume.com/v1/rooms/#{room}", @purpleume.requests[0][:url]
    assert_equal 0, close_ended
    assert_equal 1, @purpleume.requests.size
  end

  test "an empty room counts as closed and other errors are tried again" do
    paid(10)
    travel 41.minutes
    @purpleume.answer(500, '{"error":{"code":"internal","message":"try again"}}')
    assert_equal 0, close_ended
    @purpleume.answer(404, '{"error":{"code":"not_found","message":"no such room"}}')
    assert_equal 1, close_ended
  end

  test "the rake task prints how many rooms it closed" do
    Rails.application.load_tasks if Rake::Task.tasks.empty?
    assert_output("0 room(s) closed\n") { Rake::Task["consultations:close_ended"].execute }
  end

  private

  def close_ended
    RoomCloser.new(BookingStore.new(Rails.cache), Purpleume::Client.new(TEST_SECRET)).close_ended(Rules.now)
  end
end
