'use client'

import { useUser } from '@clerk/nextjs'
import { useConvexAuth, useQuery } from 'convex/react'
import { api } from '../convex/_generated/api'
import { pickPersonName } from '../lib/personName'

/** The signed-in person's name. Usernames and email addresses are left out. */
export function useSignedInName() {
  const { user } = useUser()
  const { isAuthenticated } = useConvexAuth()
  const profile = useQuery(api.users.getMyDisplayName, isAuthenticated ? {} : 'skip')
  const clerkName = [user?.firstName, user?.lastName].filter(Boolean).join(' ')
  const emails = [
    user?.primaryEmailAddress?.emailAddress,
    ...(user?.emailAddresses?.map((address) => address.emailAddress) ?? []),
  ]
  const usernames = [user?.username]

  return pickPersonName([profile?.name, clerkName], { emails, usernames })
}
