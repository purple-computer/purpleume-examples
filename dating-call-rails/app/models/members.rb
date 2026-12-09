# A stand-in for your users and your matching. In your application, the user
# comes from your sign-in (Current.user) and "may these two call each other"
# from your own matches table.
module Members
  ALL = { "alex" => "Alex", "sam" => "Sam" }.freeze

  module_function

  def exists?(id) = id.is_a?(String) && ALL.key?(id)

  def name(id) = ALL.fetch(id, id)

  # The people this user is matched with, and so may call. Here everyone is
  # matched with everyone else.
  def matches_of(id) = ALL.except(id)

  def matched?(a, b) = a != b && matches_of(a).key?(b)
end
