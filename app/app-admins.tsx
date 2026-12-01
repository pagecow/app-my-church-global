import React from 'react';
import MemberTypeScreen from '../components/MemberTypeScreen';

/** "App admins", opened from the menu under the person's picture. The same file is in both phone apps. */
export default function AppAdminsScreen() {
  return <MemberTypeScreen kind="admins" />;
}
