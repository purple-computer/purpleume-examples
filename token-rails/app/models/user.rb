# frozen_string_literal: true

# The signed-in user as the session keeps it. In your app this is your User
# model; the identity in the token is its id.
User = Data.define(:id, :name, :role) do
  def self.from_session(data)
    return nil unless data.is_a?(Hash) && data.values_at("id", "name", "role").all?(String)

    new(id: data["id"], name: data["name"], role: data["role"])
  end
end
