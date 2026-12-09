# Closes the room of every paid booking whose time is over: purpleUMe
# disconnects whoever is still in it. Their tokens have expired by then and
# the token route refuses new ones, so nobody can join again.
# config/initializers/room_closer.rb runs it every 30 seconds.
class RoomCloser
  def initialize(bookings, purpleume)
    @bookings = bookings
    @purpleume = purpleume
  end

  # Returns how many rooms were closed.
  def close_ended(now)
    @bookings.due_to_close(now).count do |booking|
      begin
        @purpleume.close_room(booking["room"])
      rescue Purpleume::Client::ApiError => e
        # not_found: nobody is in the room. Anything else is tried again next time.
        unless e.code == "not_found"
          Rails.logger.error("closing room #{booking["room"]} failed: #{e.message}")
          next false
        end
      end
      @bookings.mark_closed(booking["id"])
      Rails.logger.info("room closed booking=#{booking["id"]} room=#{booking["room"]}")
      true
    end
  end
end
