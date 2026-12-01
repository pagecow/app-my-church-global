import React from 'react';
import MemberTypeScreen from '../components/MemberTypeScreen';

/** "Group leaders", opened from the menu under the person's picture. The same file is in both phone apps. */
export default function GroupLeadersScreen() {
  return <MemberTypeScreen kind="group_leaders" />;
}
