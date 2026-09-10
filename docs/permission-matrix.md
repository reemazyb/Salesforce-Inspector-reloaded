# Permissions

The Permissions page is a read-only summary of object, field, user, and custom permissions. It is faster to search and export than Setup User Access Summary and Object Access.

Open it from the popup **Data & Metadata** section, or from the Chrome command **Permissions**.

![User summary](assets/images/permissions-user.png)

## Subject

Pick a **User**, **Profile**, or **Permission set**. A permission set group is a permission set pick. The tables show grantors as columns. The first column stays pinned.

Leave the subject empty and pick an object to see which profiles and permission sets grant OLS on that object. The live table shows at most 40 grantors. Use **Download org matrix** for the rest.

Pick an object in any view to open the Fields tab.

## Compare

Click **Compare**, then pick a second user, profile, or permission set. The tables show left vs right and default to differences only.

## Tabs

- **Objects.** CRUD, View All, and Modify All, one column group per grantor.
- **Fields.** Read and Edit. Limited to fields the current Inspector user can describe.
- **User permissions.** System permissions such as View All Data.
- **Custom permissions.** Granted custom permissions.

## Export

**Copy CSV** and **Download CSV** export the visible table.

**Download org matrix** opens a modal. Default objects are Account, Contact, Opportunity, Lead, and Case. The file is one row per profile or permission set that has `ObjectPermissions` for those objects.

Columns: Object, Object label, Parent, Kind, Read, Create, Edit, Delete, View All, Modify All.

The default grantor cap is 500. The hard cap is 2000. The file is truncated when the org has more grantors.

The page does not write FLS, OLS, or assignments. Field Creator remains the write path for new-field FLS.

## Limits

- Effective access is an OR of Profile, Permission Set, and Permission Set Group rows. It is not sharing, restriction rules, or tab settings.
- Permission set groups appear as the aggregate permission set. Member sets and muting rows are not listed.
- Missing `ObjectPermissions` or `FieldPermissions` rows display as no access.
- Non-permissionable describe fields display as Always.
- `describe` only returns fields the current Inspector user can see.
- Live grantor columns cap at 40.
