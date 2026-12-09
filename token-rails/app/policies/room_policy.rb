# frozen_string_literal: true

# Who may enter which room, in the shape of a Pundit policy (join?), without
# the gem. Replace the list of rooms with a lookup of the user's membership
# in your database.
class RoomPolicy
  attr_reader :user, :room

  def initialize(user, room)
    @user = user
    @room = room
  end

  def join?
    user.present? && ConnectionToken::GRANTS.key?(user.role) && Rails.configuration.x.purpleume.rooms.include?(room)
  end
end
