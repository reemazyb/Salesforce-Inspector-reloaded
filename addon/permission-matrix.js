/* global React ReactDOM */
import {sfConn} from "./inspector.js";
/* global initButton */
import {PageHeader} from "./components/PageHeader.js";
import {UserInfoModel, createSpinForMethod, copyToClipboard, downloadCsvFile, getSobjectsList, applyProductionStyling} from "./utils.js";
import {
  OLS_KEYS,
  SUBJECT_KINDS,
  GRANTOR_COLUMN_CAP,
  DEFAULT_ORG_OBJECTS,
  ORG_GRANTOR_CAP_DEFAULT,
  searchUsers,
  getUserById,
  getUserByUsername,
  listProfiles,
  searchPermissionSets,
  getPermissionSetsByIds,
  getUserAssignments,
  getObjectPermissions,
  getFieldPermissions,
  describeFields,
  getParentsForSobject,
  getSystemPermissionFields,
  getPermissionSetFlags,
  getCustomPermissionAccess,
  buildMatrix,
  buildObjectRows,
  buildUserPerms,
  buildCustomPerms,
  summarizeSnapshot,
  matrixToCsv,
  diffsToCsv,
  orgMatrixToCsv,
  loadOrgMatrix,
  selectVisibleGrantors,
  clampOrgGrantorCap,
  parentKindLabel,
  diffObjectRows,
  diffGrants,
  diffFls
} from "./permission-matrix-data.js";

let h = React.createElement;

const COMPARE_KINDS = [
  {key: "user", label: "User"},
  {key: "profile", label: "Profile"},
  {key: "permissionSet", label: "Permission set"}
];

const RECENT_LIMIT = 8;

function recentUsersKey(host) {
  return host + "_permissionsRecentUsers";
}

function loadRecentUsers(host) {
  try {
    const raw = localStorage.getItem(recentUsersKey(host));
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveRecentUser(host, user) {
  const slim = {
    Id: user.Id,
    Name: user.Name,
    Username: user.Username,
    Email: user.Email,
    IsActive: user.IsActive,
    Alias: user.Alias,
    ProfileId: user.ProfileId,
    Profile: user.Profile
  };
  const next = [slim].concat(loadRecentUsers(host).filter(item => item.Id !== user.Id)).slice(0, RECENT_LIMIT);
  localStorage.setItem(recentUsersKey(host), JSON.stringify(next));
  return next;
}

const SECTIONS = [
  {key: "objects", label: "Objects"},
  {key: "fields", label: "Fields"},
  {key: "userPerms", label: "User permissions"},
  {key: "customPerms", label: "Custom permissions"}
];

class Model {
  constructor({sfHost, args}) {
    this.sfHost = sfHost;
    this.sfLink = "https://" + sfHost;
    this.orgName = sfHost.split(".")[0]?.toUpperCase() || "";
    this.spinnerCount = 0;
    this.reactCallback = null;
    this.errorMessage = null;
    this.infoMessage = null;
    this.loadGen = 0;

    this.subjectKind = SUBJECT_KINDS.some(item => item.key === args.get("subjectKind"))
      ? args.get("subjectKind")
      : (args.get("mode") === "profile" ? "profile" : "user");
    this.section = SECTIONS.some(item => item.key === args.get("section")) ? args.get("section") : "objects";
    this.compareEnabled = args.get("compare") === "1" || args.get("mode") === "compare";
    this.showHelp = false;
    this.grantorHidden = 0;
    this.grantorTotal = 0;
    this.orgExport = {
      open: false,
      objects: DEFAULT_ORG_OBJECTS.slice(),
      cap: ORG_GRANTOR_CAP_DEFAULT,
      includeProfile: true,
      includePermissionSet: true,
      includeGroup: true,
      objectQuery: "",
      objectResults: [],
      rows: [],
      truncated: false,
      error: null,
      loading: false
    };
    this.sobjects = [];
    this.sobjectLabels = {};
    this.profiles = [];
    this.userQuery = "";
    this.userResults = [];
    this.showUserResults = false;
    this.selectedUser = null;
    this.objectQuery = "";
    this.objectResults = [];
    this.showObjectResults = false;
    this.selectedObject = null;
    this.selectedProfile = null;
    this.permSetQuery = "";
    this.permSetResults = [];
    this.showPermSetResults = false;
    this.selectedParents = [];
    this.parents = [];
    this.matrix = null;
    this.objectRows = [];
    this.userPerms = [];
    this.customPerms = [];
    this.summary = null;
    this.systemPermFields = [];
    this.fieldFilter = "";
    this.objectFilter = "";
    this.permFilter = "";
    this.hideNoAccess = true;
    this.hideNonPermissionable = false;
    this.hideUngrantedUserPerms = true;
    this.hideUnchanged = true;
    this.activeUsersOnly = true;
    this.recentUsers = loadRecentUsers(sfHost);
    this.userHighlight = -1;
    this.compareLeftKind = args.get("leftKind") || this.subjectKind;
    this.compareRightKind = args.get("compareKind") || args.get("rightKind") || "user";
    this.compareLeft = null;
    this.compareRight = null;
    this.compareLeftQuery = "";
    this.compareRightQuery = "";
    this.compareResultsLeft = [];
    this.compareResultsRight = [];
    this.showCompareResultsLeft = false;
    this.showCompareResultsRight = false;
    this.leftSnapshot = null;
    this.rightSnapshot = null;
    this.objectDiffs = [];
    this.userPermDiffs = [];
    this.customPermDiffs = [];
    this.flsDiffs = [];

    this.userSearchTimer = null;
    this.permSetSearchTimer = null;

    applyProductionStyling(sfHost);
    this.spinFor = createSpinForMethod(this);
    this.userInfoModel = new UserInfoModel(this.spinFor.bind(this));
    document.title = "Permissions";

    this.spinFor(this.initialize(args));
  }

  didUpdate(cb) {
    if (this.reactCallback) {
      this.reactCallback(cb);
    }
  }

  async initialize(args) {
    try {
      const [sobjects, profiles, systemPermFields] = await Promise.all([
        getSobjectsList(this.sfHost),
        listProfiles(),
        getSystemPermissionFields().catch(() => [])
      ]);
      this.sobjects = sobjects || [];
      this.sobjectLabels = {};
      for (const obj of this.sobjects) {
        this.sobjectLabels[obj.name] = obj.label || obj.name;
      }
      this.profiles = profiles;
      this.systemPermFields = systemPermFields;

      const objectType = args.get("objectType");
      if (objectType) {
        this.selectedObject = this.sobjects.find(obj => obj.name === objectType) || {name: objectType, label: objectType};
        this.objectQuery = this.selectedObject.name;
      }

      const userId = args.get("subjectId") && this.subjectKind === "user" ? args.get("subjectId") : args.get("userId");
      if (userId) {
        this.subjectKind = "user";
        const user = await getUserById(userId);
        if (user) {
          this.selectedUser = user;
          this.userQuery = user.Name;
          this.parents = await getUserAssignments(user.Id);
        }
      }

      const profileId = (this.subjectKind !== "user" && args.get("subjectId")) || args.get("profileId");
      if (profileId) {
        this.selectedProfile = this.profiles.find(profile => profile.profileId === profileId || profile.id === profileId) || null;
        if (!this.selectedProfile) {
          const found = await getPermissionSetsByIds([profileId]);
          this.selectedProfile = found[0] || null;
        }
        if (this.selectedProfile && this.selectedProfile.kind === "group") {
          this.subjectKind = "permissionSet";
        } else if (this.selectedProfile && this.selectedProfile.kind === "permissionSet") {
          this.subjectKind = "permissionSet";
        } else if (this.selectedProfile) {
          this.subjectKind = "profile";
        }
      }

      const parentIds = (args.get("parentIds") || "").split(",").map(id => id.trim()).filter(Boolean);
      if (parentIds.length) {
        this.selectedParents = await getPermissionSetsByIds(parentIds);
      }

      const compareId = args.get("compareId") || args.get("rightId");
      if (compareId) {
        this.compareEnabled = true;
        if (this.compareRightKind === "user") {
          this.compareRight = await getUserById(compareId);
        } else {
          this.compareRight = this.profiles.find(item => item.id === compareId || item.profileId === compareId)
            || (await getPermissionSetsByIds([compareId]))[0] || null;
        }
        if (this.compareRight) {
          this.compareRightQuery = this.compareRight.label || this.compareRight.Name || "";
        }
      }

      const leftId = args.get("leftId");
      if (leftId && !this.selectedUser && !this.selectedProfile) {
        this.compareEnabled = true;
        this.subjectKind = args.get("leftKind") || this.subjectKind;
        if (this.subjectKind === "user") {
          const user = await getUserById(leftId);
          if (user) {
            this.selectedUser = user;
            this.userQuery = user.Name;
          }
        } else {
          this.selectedProfile = this.profiles.find(item => item.id === leftId || item.profileId === leftId)
            || (await getPermissionSetsByIds([leftId]))[0] || null;
        }
      }

      await this.refreshMatrix();
    } catch (err) {
      this.errorMessage = err.message || String(err);
    }
  }

  syncUrl() {
    const args = new URLSearchParams();
    args.set("host", this.sfHost);
    args.set("subjectKind", this.subjectKind);
    args.set("section", this.section);
    if (this.selectedObject) {
      args.set("objectType", this.selectedObject.name);
    }
    if (this.subjectKind === "user" && this.selectedUser) {
      args.set("subjectId", this.selectedUser.Id);
    }
    if (this.subjectKind !== "user" && this.selectedProfile) {
      args.set("subjectId", this.selectedProfile.profileId || this.selectedProfile.id);
    }
    if (this.selectedParents.length) {
      args.set("parentIds", this.selectedParents.map(parent => parent.id).join(","));
    }
    if (this.compareEnabled) {
      args.set("compare", "1");
      args.set("compareKind", this.compareRightKind);
      if (this.compareRight) {
        args.set("compareId", this.compareRight.id || this.compareRight.Id);
      }
    }
    history.replaceState(null, "", location.pathname + "?" + args.toString());
  }

  viewKind() {
    if (this.compareEnabled && this.hasSubject() && this.compareRight) {
      return "compare";
    }
    if (this.hasSubject()) {
      return "lookup";
    }
    if (this.selectedObject) {
      return "objectOnly";
    }
    return "idle";
  }

  hasSubject() {
    if (this.subjectKind === "user") {
      return !!this.selectedUser;
    }
    return !!this.selectedProfile;
  }

  setSubjectKind(kind) {
    this.subjectKind = kind;
    this.selectedUser = null;
    this.selectedProfile = null;
    this.userQuery = "";
    this.permSetQuery = "";
    this.parents = [];
    this.clearResults();
    this.errorMessage = null;
    if (this.section === "fields" && !this.selectedObject) {
      this.section = "objects";
    }
    this.syncUrl();
    this.spinFor(this.refreshMatrix());
  }

  setCompareEnabled(enabled) {
    this.compareEnabled = !!enabled;
    if (!this.compareEnabled) {
      this.compareRight = null;
      this.compareRightQuery = "";
    }
    this.syncUrl();
    this.spinFor(this.refreshMatrix());
  }

  setSection(section) {
    this.section = section;
    this.syncUrl();
  }

  setUserQuery(value) {
    this.userQuery = value;
    this.showUserResults = true;
    this.userHighlight = 0;
    if (this.userSearchTimer) {
      clearTimeout(this.userSearchTimer);
    }
    const term = value.trim();
    if (!term) {
      this.userResults = this.recentUsers;
      return;
    }
    if (term.length < 2) {
      this.userResults = [];
      return;
    }
    this.userSearchTimer = setTimeout(() => {
      this.spinFor(this.runUserSearch(term));
    }, 250);
  }

  async runUserSearch(term) {
    try {
      this.userResults = await searchUsers(term, {activeOnly: this.activeUsersOnly});
      this.showUserResults = true;
      this.userHighlight = this.userResults.length ? 0 : -1;
    } catch (err) {
      this.errorMessage = err.message;
      this.userResults = [];
    }
  }

  async selectUser(user) {
    this.selectedUser = user;
    this.userQuery = user.Name;
    this.userResults = [];
    this.showUserResults = false;
    this.userHighlight = -1;
    this.errorMessage = null;
    this.recentUsers = saveRecentUser(this.sfHost, user);
    this.syncUrl();
    try {
      this.parents = await getUserAssignments(user.Id);
    } catch (err) {
      this.parents = [];
      this.errorMessage = err.message;
    }
    await this.refreshMatrix();
  }

  async selectMe() {
    const username = this.userInfoModel && this.userInfoModel.userName;
    if (!username || username === "Unknown") {
      this.errorMessage = "Current user is not loaded yet.";
      return;
    }
    const user = await getUserByUsername(username);
    if (!user) {
      this.errorMessage = "Could not find the current user.";
      return;
    }
    await this.selectUser(user);
  }

  onUserKeyDown(key) {
    if (key === "Escape") {
      this.showUserResults = false;
      this.userHighlight = -1;
      return;
    }
    if (!this.showUserResults || !this.userResults.length) {
      return;
    }
    if (key === "ArrowDown") {
      this.userHighlight = Math.min(this.userResults.length - 1, this.userHighlight + 1);
      return;
    }
    if (key === "ArrowUp") {
      this.userHighlight = Math.max(0, this.userHighlight - 1);
      return;
    }
    if (key === "Enter" && this.userHighlight >= 0) {
      this.spinFor(this.selectUser(this.userResults[this.userHighlight]));
    }
  }

  clearUser() {
    this.selectedUser = null;
    this.userQuery = "";
    this.parents = [];
    this.clearResults();
    this.syncUrl();
  }

  setObjectQuery(value) {
    this.objectQuery = value;
    this.showObjectResults = true;
    const term = value.trim().toLowerCase();
    if (!term) {
      this.objectResults = [];
      return;
    }
    this.objectResults = this.sobjects.filter(obj =>
      (obj.name && obj.name.toLowerCase().includes(term))
      || (obj.label && obj.label.toLowerCase().includes(term))
    ).slice(0, 25);
  }

  async selectObject(obj) {
    this.selectedObject = obj;
    this.objectQuery = obj.name;
    this.objectResults = [];
    this.showObjectResults = false;
    this.syncUrl();
    await this.refreshMatrix();
  }

  clearObject() {
    this.selectedObject = null;
    this.objectQuery = "";
    this.matrix = this.matrix ? Object.assign({}, this.matrix, {fls: []}) : null;
    if (this.section === "fields") {
      this.section = "objects";
    }
    this.syncUrl();
    this.spinFor(this.refreshMatrix());
  }

  async selectProfile(profileId) {
    this.selectedProfile = this.profiles.find(profile => profile.id === profileId) || null;
    this.syncUrl();
    await this.refreshMatrix();
  }

  setPermSetQuery(value) {
    this.permSetQuery = value;
    this.showPermSetResults = true;
    if (this.permSetSearchTimer) {
      clearTimeout(this.permSetSearchTimer);
    }
    const term = value.trim();
    if (term.length < 2) {
      this.permSetResults = [];
      return;
    }
    this.permSetSearchTimer = setTimeout(() => {
      this.spinFor(this.runPermSetSearch(term));
    }, 250);
  }

  async runPermSetSearch(term) {
    try {
      const results = await searchPermissionSets(term);
      if (this.subjectKind === "permissionSet" && !this.selectedProfile) {
        this.permSetResults = results;
      } else {
        const selected = new Set(this.selectedParents.map(parent => parent.id));
        this.permSetResults = results.filter(parent => !selected.has(parent.id));
      }
      this.showPermSetResults = true;
    } catch (err) {
      this.errorMessage = err.message;
      this.permSetResults = [];
    }
  }

  async selectScopeParent(parent) {
    this.selectedProfile = parent;
    this.permSetQuery = "";
    this.permSetResults = [];
    this.showPermSetResults = false;
    this.syncUrl();
    await this.refreshMatrix();
  }

  async addParent(parent) {
    if (this.selectedParents.some(item => item.id === parent.id)) {
      return;
    }
    this.selectedParents = this.selectedParents.concat(parent);
    this.permSetResults = this.permSetResults.filter(item => item.id !== parent.id);
    this.permSetQuery = "";
    this.showPermSetResults = false;
    this.syncUrl();
    await this.refreshMatrix();
  }

  async addProfileParent(profileId) {
    const profile = this.profiles.find(item => item.id === profileId);
    if (profile) {
      await this.addParent(profile);
    }
  }

  async removeParent(parentId) {
    this.selectedParents = this.selectedParents.filter(parent => parent.id !== parentId);
    this.syncUrl();
    await this.refreshMatrix();
  }

  canLoad() {
    return this.viewKind() !== "idle";
  }

  clearResults() {
    this.matrix = null;
    this.objectRows = [];
    this.userPerms = [];
    this.customPerms = [];
    this.summary = null;
  }

  async refreshMatrix() {
    const gen = ++this.loadGen;
    this.errorMessage = null;
    this.infoMessage = null;
    this.grantorHidden = 0;
    this.grantorTotal = 0;
    if (!this.canLoad()) {
      this.clearResults();
      return;
    }
    try {
      if (this.viewKind() === "compare") {
        await this.refreshCompare(gen);
        return;
      }
      let parents = [];
      let objectPerms = [];
      if (this.viewKind() === "objectOnly") {
        const loaded = await getParentsForSobject(this.selectedObject.name);
        if (gen !== this.loadGen) {
          return;
        }
        const extra = this.selectedParents.filter(parent => !loaded.parents.some(item => item.id === parent.id));
        const merged = loaded.parents.concat(extra);
        const visible = selectVisibleGrantors(merged, {
          pinnedIds: this.selectedParents.map(parent => parent.id),
          cap: GRANTOR_COLUMN_CAP
        });
        parents = visible.parents;
        this.grantorHidden = visible.hidden;
        this.grantorTotal = visible.total;
        this.parents = parents;
        const visibleIds = new Set(parents.map(parent => parent.id));
        objectPerms = loaded.objectPerms.filter(row => visibleIds.has(row.ParentId));
        const extraVisible = extra.filter(parent => visibleIds.has(parent.id));
        if (extraVisible.length) {
          const extraPerms = await getObjectPermissions(extraVisible.map(parent => parent.id), this.selectedObject.name);
          objectPerms = objectPerms.concat(extraPerms);
        }
      } else if (this.subjectKind === "user") {
        parents = this.parents.length ? this.parents : await getUserAssignments(this.selectedUser.Id);
        this.parents = parents;
        objectPerms = await getObjectPermissions(parents.map(parent => parent.id));
      } else {
        parents = [this.selectedProfile];
        this.parents = parents;
        objectPerms = await getObjectPermissions([this.selectedProfile.id]);
      }
      if (gen !== this.loadGen) {
        return;
      }
      const snapshot = await this.buildSnapshot(parents, objectPerms, this.selectedObject && this.selectedObject.name);
      if (gen !== this.loadGen) {
        return;
      }
      this.applySnapshot(snapshot);
      const notices = [];
      if (this.grantorHidden) {
        notices.push("Showing " + parents.length + " of " + this.grantorTotal + " grantors. Download org matrix for the full list.");
      }
      if (this.selectedObject) {
        notices.push("Field list is limited to fields you can describe.");
      }
      this.infoMessage = notices.length ? notices.join(" ") : null;
    } catch (err) {
      this.clearResults();
      this.errorMessage = err.message || String(err);
    }
  }

  async buildSnapshot(parents, objectPerms, sobjectName) {
    const parentIds = parents.map(parent => parent.id);
    const fieldNames = this.systemPermFields.map(field => field.name);
    const [flagRecords, customAccess, fieldBundle] = await Promise.all([
      getPermissionSetFlags(parentIds, fieldNames),
      getCustomPermissionAccess(parentIds),
      sobjectName ? this.loadFieldBundle(parentIds, sobjectName) : Promise.resolve({fields: [], fieldPerms: []})
    ]);
    const matrix = sobjectName
      ? buildMatrix({
        fields: fieldBundle.fields,
        parents,
        objectPerms: objectPerms.filter(row => row.SobjectType === sobjectName),
        fieldPerms: fieldBundle.fieldPerms,
        sobject: sobjectName,
        sobjectLabels: this.sobjectLabels
      })
      : {ols: null, fls: [], objectRows: []};
    const objectRows = buildObjectRows({parents, objectPerms, sobjectLabels: this.sobjectLabels});
    const userPerms = buildUserPerms({parents, fields: this.systemPermFields, records: flagRecords});
    const customPerms = buildCustomPerms({
      parents,
      accessRows: customAccess.accessRows,
      customPerms: customAccess.customPerms
    });
    return {
      parents,
      matrix,
      objectRows,
      userPerms,
      customPerms,
      summary: summarizeSnapshot({parents, objectRows, userPerms, customPerms})
    };
  }

  applySnapshot(snapshot) {
    this.parents = snapshot.parents;
    this.matrix = snapshot.matrix;
    this.objectRows = snapshot.objectRows;
    this.userPerms = snapshot.userPerms;
    this.customPerms = snapshot.customPerms;
    this.summary = snapshot.summary;
  }

  async snapshotForSubject(subject, kind) {
    if (kind === "user") {
      const parents = await getUserAssignments(subject.Id);
      const objectPerms = await getObjectPermissions(parents.map(parent => parent.id));
      return this.buildSnapshot(parents, objectPerms, this.selectedObject && this.selectedObject.name);
    }
    const parent = subject.id ? subject : await this.parentFromId(subject.Id || subject.id);
    const objectPerms = await getObjectPermissions([parent.id]);
    return this.buildSnapshot([parent], objectPerms, this.selectedObject && this.selectedObject.name);
  }

  async parentFromId(id) {
    const found = this.profiles.find(item => item.id === id || item.profileId === id);
    if (found) {
      return found;
    }
    const loaded = await getPermissionSetsByIds([id]);
    return loaded[0];
  }

  async refreshCompare(gen) {
    const leftSubject = this.subjectKind === "user" ? this.selectedUser : this.selectedProfile;
    const [leftSnapshot, rightSnapshot] = await Promise.all([
      this.snapshotForSubject(leftSubject, this.subjectKind),
      this.snapshotForSubject(this.compareRight, this.compareRightKind)
    ]);
    if (gen !== this.loadGen) {
      return;
    }
    this.leftSnapshot = leftSnapshot;
    this.rightSnapshot = rightSnapshot;
    this.objectDiffs = diffObjectRows(leftSnapshot.objectRows, rightSnapshot.objectRows);
    this.userPermDiffs = diffGrants(leftSnapshot.userPerms, rightSnapshot.userPerms);
    this.customPermDiffs = diffGrants(leftSnapshot.customPerms, rightSnapshot.customPerms);
    this.flsDiffs = diffFls(leftSnapshot.matrix && leftSnapshot.matrix.fls, rightSnapshot.matrix && rightSnapshot.matrix.fls);
    this.summary = {
      assignmentCount: (leftSnapshot.parents.length) + " / " + (rightSnapshot.parents.length),
      objectCount: this.objectDiffs.filter(item => item.changed).length,
      createCount: this.objectDiffs.filter(item => item.left.create !== item.right.create).length,
      userPermCount: this.userPermDiffs.filter(item => item.changed).length,
      customPermCount: this.customPermDiffs.filter(item => item.changed).length,
      viewAllData: false,
      modifyAllData: false
    };
    this.matrix = leftSnapshot.matrix;
    this.objectRows = leftSnapshot.objectRows;
    this.userPerms = leftSnapshot.userPerms;
    this.customPerms = leftSnapshot.customPerms;
    this.parents = leftSnapshot.parents.concat(rightSnapshot.parents);
  }

  compareLabel(side) {
    const subject = side === "left"
      ? (this.subjectKind === "user" ? this.selectedUser : this.selectedProfile)
      : this.compareRight;
    if (!subject) {
      return side === "left" ? "Left" : "Right";
    }
    return subject.label || subject.Name || subject.Username || (side === "left" ? "Left" : "Right");
  }

  async setCompareKind(side, kind) {
    if (side === "left") {
      this.compareLeftKind = kind;
      this.compareLeft = null;
      this.compareLeftQuery = "";
    } else {
      this.compareRightKind = kind;
      this.compareRight = null;
      this.compareRightQuery = "";
    }
    this.syncUrl();
    await this.refreshMatrix();
  }

  async selectCompareSubject(side, subject) {
    if (side === "left") {
      this.compareLeft = subject;
      this.compareLeftQuery = subject.label || subject.Name || "";
      this.showCompareResultsLeft = false;
      this.compareResultsLeft = [];
    } else {
      this.compareRight = subject;
      this.compareRightQuery = subject.label || subject.Name || "";
      this.showCompareResultsRight = false;
      this.compareResultsRight = [];
    }
    this.syncUrl();
    await this.refreshMatrix();
  }

  setCompareQuery(side, value) {
    const kind = side === "left" ? this.compareLeftKind : this.compareRightKind;
    if (side === "left") {
      this.compareLeftQuery = value;
      this.showCompareResultsLeft = true;
    } else {
      this.compareRightQuery = value;
      this.showCompareResultsRight = true;
    }
    const term = value.trim();
    if (kind === "user") {
      if (!term) {
        const recents = this.recentUsers;
        if (side === "left") {
          this.compareResultsLeft = recents;
        } else {
          this.compareResultsRight = recents;
        }
        return;
      }
      if (term.length < 2) {
        return;
      }
    }
    if (this.permSetSearchTimer) {
      clearTimeout(this.permSetSearchTimer);
    }
    this.permSetSearchTimer = setTimeout(() => {
      this.spinFor(this.runCompareSearch(side, term));
    }, 250);
  }

  async runCompareSearch(side, term) {
    const kind = side === "left" ? this.compareLeftKind : this.compareRightKind;
    let results = [];
    if (kind === "user") {
      results = await searchUsers(term, {activeOnly: this.activeUsersOnly});
    } else if (kind === "permissionSet") {
      results = await searchPermissionSets(term);
    }
    if (side === "left") {
      this.compareResultsLeft = results;
      this.showCompareResultsLeft = true;
    } else {
      this.compareResultsRight = results;
      this.showCompareResultsRight = true;
    }
  }

  async loadFieldBundle(parentIds, sobject) {
    const [fields, fieldPerms] = await Promise.all([
      describeFields(sobject),
      getFieldPermissions(parentIds, sobject)
    ]);
    return {fields, fieldPerms};
  }

  filteredObjectRows() {
    const term = this.objectFilter.trim().toLowerCase();
    return this.objectRows.filter(row => {
      if (this.hideNoAccess && !OLS_KEYS.some(item => row.effective[item.key])) {
        return false;
      }
      if (!term) {
        return true;
      }
      return row.sobject.toLowerCase().includes(term) || (row.label && row.label.toLowerCase().includes(term));
    });
  }

  filteredObjectDiffs() {
    const term = this.objectFilter.trim().toLowerCase();
    return this.objectDiffs.filter(row => {
      if (this.hideUnchanged && !row.changed) {
        return false;
      }
      if (!term) {
        return true;
      }
      return row.sobject.toLowerCase().includes(term) || (row.label && row.label.toLowerCase().includes(term));
    });
  }

  filteredUserPermDiffs() {
    const term = this.permFilter.trim().toLowerCase();
    return this.userPermDiffs.filter(row => {
      if (this.hideUnchanged && !row.changed) {
        return false;
      }
      if (!term) {
        return true;
      }
      return String(row.label).toLowerCase().includes(term) || String(row.key).toLowerCase().includes(term);
    });
  }

  filteredCustomPermDiffs() {
    const term = this.permFilter.trim().toLowerCase();
    return this.customPermDiffs.filter(row => {
      if (this.hideUnchanged && !row.changed) {
        return false;
      }
      if (!term) {
        return true;
      }
      return String(row.label).toLowerCase().includes(term) || String(row.name || "").toLowerCase().includes(term);
    });
  }

  filteredFlsDiffs() {
    const term = this.fieldFilter.trim().toLowerCase();
    return this.flsDiffs.filter(row => {
      if (this.hideUnchanged && !row.changed) {
        return false;
      }
      if (!term) {
        return true;
      }
      return row.name.toLowerCase().includes(term) || (row.label && row.label.toLowerCase().includes(term));
    });
  }

  filteredFls() {
    if (!this.matrix || !this.matrix.fls) {
      return [];
    }
    const term = this.fieldFilter.trim().toLowerCase();
    return this.matrix.fls.filter(field => {
      if (this.hideNonPermissionable && !field.permissionable) {
        return false;
      }
      if (this.hideNoAccess && !field.effective.read && !field.effective.edit && !field.alwaysRead) {
        return false;
      }
      if (!term) {
        return true;
      }
      return field.name.toLowerCase().includes(term) || (field.label && field.label.toLowerCase().includes(term));
    });
  }

  filteredUserPerms() {
    const term = this.permFilter.trim().toLowerCase();
    return this.userPerms.filter(perm => {
      if (this.hideUngrantedUserPerms && !perm.granted) {
        return false;
      }
      if (!term) {
        return true;
      }
      return perm.label.toLowerCase().includes(term) || perm.key.toLowerCase().includes(term);
    });
  }

  filteredCustomPerms() {
    const term = this.permFilter.trim().toLowerCase();
    if (!term) {
      return this.customPerms;
    }
    return this.customPerms.filter(perm =>
      perm.label.toLowerCase().includes(term) || perm.name.toLowerCase().includes(term)
    );
  }

  csvFileName() {
    const parts = ["permissions", this.viewKind()];
    if (this.selectedUser) {
      parts.push(this.selectedUser.Username || this.selectedUser.Name);
    }
    if (this.selectedProfile) {
      parts.push(this.selectedProfile.label);
    }
    if (this.selectedObject) {
      parts.push(this.selectedObject.name);
    }
    return parts.join("-").replace(/[^\w.-]+/g, "_") + ".csv";
  }

  buildCsv() {
    if (this.viewKind() === "compare") {
      return diffsToCsv({
        leftLabel: this.compareLabel("left"),
        rightLabel: this.compareLabel("right"),
        objectName: this.selectedObject ? this.selectedObject.name : "",
        objectDiffs: this.filteredObjectDiffs(),
        flsDiffs: this.filteredFlsDiffs(),
        userPermDiffs: this.filteredUserPermDiffs(),
        customPermDiffs: this.filteredCustomPermDiffs()
      });
    }
    const filteredMatrix = this.matrix
      ? Object.assign({}, this.matrix, {fls: this.filteredFls()})
      : null;
    return matrixToCsv({
      objectName: this.selectedObject ? this.selectedObject.name : "",
      parents: this.parents,
      matrix: filteredMatrix,
      objectRows: this.filteredObjectRows(),
      userPerms: this.hideUngrantedUserPerms ? this.userPerms.filter(item => item.granted) : this.userPerms,
      customPerms: this.customPerms
    });
  }

  exportCsv() {
    downloadCsvFile(this.buildCsv(), this.csvFileName());
  }

  copyCsv() {
    copyToClipboard(this.buildCsv());
  }

  hasExport() {
    if (this.viewKind() === "compare") {
      return !!(this.objectDiffs.length || this.flsDiffs.length || this.userPermDiffs.length || this.customPermDiffs.length);
    }
    return !!(this.objectRows.length || (this.matrix && this.matrix.fls && this.matrix.fls.length) || this.userPerms.length || this.customPerms.length);
  }

  openOrgExport() {
    this.orgExport.open = true;
    this.orgExport.error = null;
  }

  closeOrgExport() {
    this.orgExport.open = false;
    this.orgExport.loading = false;
  }

  setOrgExportCap(value) {
    this.orgExport.cap = clampOrgGrantorCap(value);
  }

  setOrgObjectQuery(value) {
    this.orgExport.objectQuery = value;
    const term = value.trim().toLowerCase();
    if (!term) {
      this.orgExport.objectResults = [];
      return;
    }
    this.orgExport.objectResults = this.sobjects.filter(obj =>
      (obj.name && obj.name.toLowerCase().includes(term))
      || (obj.label && obj.label.toLowerCase().includes(term))
    ).filter(obj => this.orgExport.objects.indexOf(obj.name) === -1).slice(0, 25);
  }

  addOrgObject(name) {
    if (!name || this.orgExport.objects.indexOf(name) !== -1) {
      return;
    }
    this.orgExport.objects = this.orgExport.objects.concat(name);
    this.orgExport.objectQuery = "";
    this.orgExport.objectResults = [];
  }

  removeOrgObject(name) {
    this.orgExport.objects = this.orgExport.objects.filter(item => item !== name);
  }

  includeKinds() {
    const kinds = [];
    if (this.orgExport.includeProfile) {
      kinds.push("profile");
    }
    if (this.orgExport.includePermissionSet) {
      kinds.push("permissionSet");
    }
    if (this.orgExport.includeGroup) {
      kinds.push("group");
    }
    return kinds;
  }

  async runOrgExport() {
    this.orgExport.loading = true;
    this.orgExport.error = null;
    try {
      const result = await loadOrgMatrix({
        objectNames: this.orgExport.objects,
        cap: this.orgExport.cap,
        sobjectLabels: this.sobjectLabels,
        includeKinds: this.includeKinds()
      });
      this.orgExport.rows = result.rows;
      this.orgExport.truncated = result.truncated;
      downloadCsvFile(orgMatrixToCsv(result.rows, result.truncated), "permissions-org-matrix.csv");
      this.orgExport.open = false;
    } catch (err) {
      this.orgExport.error = err.message || String(err);
    }
    this.orgExport.loading = false;
  }
}

function accessCell(granted, always) {
  if (always) {
    return h("span", {className: "pm-cell-always", title: "Not permissionable"}, "Always");
  }
  if (granted) {
    return h("span", {className: "pm-cell-true"}, "Yes");
  }
  return h("span", {className: "pm-cell-false"}, "No");
}

function sourceText(sources) {
  return (sources || []).join(", ");
}

class App extends React.Component {
  constructor(props) {
    super(props);
    this.onSubjectKind = this.onSubjectKind.bind(this);
    this.onToggleCompare = this.onToggleCompare.bind(this);
    this.onToggleHelp = this.onToggleHelp.bind(this);
    this.onOpenOrgExport = this.onOpenOrgExport.bind(this);
    this.onCloseOrgExport = this.onCloseOrgExport.bind(this);
    this.onOrgDownload = this.onOrgDownload.bind(this);
    this.onOrgObjectQuery = this.onOrgObjectQuery.bind(this);
    this.onOrgCap = this.onOrgCap.bind(this);
    this.onSectionChange = this.onSectionChange.bind(this);
    this.onUserQuery = this.onUserQuery.bind(this);
    this.onSelectUser = this.onSelectUser.bind(this);
    this.onClearUser = this.onClearUser.bind(this);
    this.onObjectQuery = this.onObjectQuery.bind(this);
    this.onSelectObject = this.onSelectObject.bind(this);
    this.onClearObject = this.onClearObject.bind(this);
    this.onSelectProfile = this.onSelectProfile.bind(this);
    this.onProfileParentChange = this.onProfileParentChange.bind(this);
    this.onPermSetQuery = this.onPermSetQuery.bind(this);
    this.onAddPermSet = this.onAddPermSet.bind(this);
    this.onSelectScopeParent = this.onSelectScopeParent.bind(this);
    this.onRemoveParent = this.onRemoveParent.bind(this);
    this.onFieldFilter = this.onFieldFilter.bind(this);
    this.onObjectFilter = this.onObjectFilter.bind(this);
    this.onPermFilter = this.onPermFilter.bind(this);
    this.onToggleHideNoAccess = this.onToggleHideNoAccess.bind(this);
    this.onToggleHideNonPermissionable = this.onToggleHideNonPermissionable.bind(this);
    this.onToggleHideUngranted = this.onToggleHideUngranted.bind(this);
    this.onExportCsv = this.onExportCsv.bind(this);
    this.onCopyCsv = this.onCopyCsv.bind(this);

    this.onSelectMe = this.onSelectMe.bind(this);
    this.onUserKeyDown = this.onUserKeyDown.bind(this);
    this.onUserFocus = this.onUserFocus.bind(this);
    this.onToggleActiveOnly = this.onToggleActiveOnly.bind(this);
    this.onToggleHideUnchanged = this.onToggleHideUnchanged.bind(this);
    this.onCompareKind = this.onCompareKind.bind(this);
    this.onDocumentClick = this.onDocumentClick.bind(this);
    this.onWindowKeyDown = this.onWindowKeyDown.bind(this);
  }

  componentDidMount() {
    document.addEventListener("click", this.onDocumentClick);
    window.addEventListener("keydown", this.onWindowKeyDown, true);
  }

  componentWillUnmount() {
    document.removeEventListener("click", this.onDocumentClick);
    window.removeEventListener("keydown", this.onWindowKeyDown, true);
  }

  onWindowKeyDown(e) {
    if ((e.key === "Escape" || e.key === "Esc") && this.props.model.orgExport.open) {
      e.stopPropagation();
      this.props.model.closeOrgExport();
      this.props.model.didUpdate();
    }
  }

  onDocumentClick() {
    let {model} = this.props;
    if (model.showUserResults || model.showObjectResults || model.showPermSetResults || model.showCompareResultsLeft || model.showCompareResultsRight) {
      model.showUserResults = false;
      model.showObjectResults = false;
      model.showPermSetResults = false;
      model.showCompareResultsLeft = false;
      model.showCompareResultsRight = false;
      model.didUpdate();
    }
  }

  onSubjectKind(kind) {
    this.props.model.setSubjectKind(kind);
    this.props.model.didUpdate();
  }

  onToggleCompare() {
    this.props.model.setCompareEnabled(!this.props.model.compareEnabled);
    this.props.model.didUpdate();
  }

  onToggleHelp() {
    this.props.model.showHelp = !this.props.model.showHelp;
    this.props.model.didUpdate();
  }

  onOpenOrgExport() {
    this.props.model.openOrgExport();
    this.props.model.didUpdate();
  }

  onCloseOrgExport() {
    this.props.model.closeOrgExport();
    this.props.model.didUpdate();
  }

  onOrgDownload() {
    this.props.model.spinFor(this.props.model.runOrgExport());
    this.props.model.didUpdate();
  }

  onOrgObjectQuery(e) {
    e.stopPropagation();
    this.props.model.setOrgObjectQuery(e.target.value);
    this.props.model.didUpdate();
  }

  onAddOrgObject(name) {
    this.props.model.addOrgObject(name);
    this.props.model.didUpdate();
  }

  onRemoveOrgObject(name) {
    this.props.model.removeOrgObject(name);
    this.props.model.didUpdate();
  }

  onOrgCap(e) {
    this.props.model.setOrgExportCap(e.target.value);
    this.props.model.didUpdate();
  }

  onOrgKind(field, e) {
    this.props.model.orgExport[field] = e.target.checked;
    this.props.model.didUpdate();
  }

  onSectionChange(key) {
    this.props.model.setSection(key);
    this.props.model.didUpdate();
  }

  onUserQuery(e) {
    e.stopPropagation();
    this.props.model.setUserQuery(e.target.value);
    this.props.model.didUpdate();
  }

  onUserFocus(e) {
    e.stopPropagation();
    let {model} = this.props;
    if (!model.userQuery.trim() && model.recentUsers.length) {
      model.userResults = model.recentUsers;
      model.showUserResults = true;
      model.userHighlight = 0;
      model.didUpdate();
    }
  }

  onUserKeyDown(e) {
    const key = e.key;
    if (key === "ArrowDown" || key === "ArrowUp" || key === "Enter" || key === "Escape") {
      e.preventDefault();
      this.props.model.onUserKeyDown(key);
      this.props.model.didUpdate();
    }
  }

  onSelectMe() {
    this.props.model.spinFor(this.props.model.selectMe());
    this.props.model.didUpdate();
  }

  onToggleActiveOnly(e) {
    this.props.model.activeUsersOnly = e.target.checked;
    if (this.props.model.userQuery.trim().length >= 2) {
      this.props.model.spinFor(this.props.model.runUserSearch(this.props.model.userQuery.trim()));
    }
    this.props.model.didUpdate();
  }

  onToggleHideUnchanged(e) {
    this.props.model.hideUnchanged = e.target.checked;
    this.props.model.didUpdate();
  }

  onCompareKind(side, kind) {
    this.props.model.spinFor(this.props.model.setCompareKind(side, kind));
    this.props.model.didUpdate();
  }

  onCompareQuery(side, e) {
    e.stopPropagation();
    this.props.model.setCompareQuery(side, e.target.value);
    this.props.model.didUpdate();
  }

  onSelectCompareSubject(side, subject) {
    this.props.model.spinFor(this.props.model.selectCompareSubject(side, subject));
    this.props.model.didUpdate();
  }

  onCompareProfile(side, e) {
    const profile = this.props.model.profiles.find(item => item.id === e.target.value);
    if (profile) {
      this.props.model.spinFor(this.props.model.selectCompareSubject(side, profile));
    }
    this.props.model.didUpdate();
  }

  onSelectUser(user) {
    this.props.model.spinFor(this.props.model.selectUser(user));
    this.props.model.didUpdate();
  }

  onClearUser() {
    this.props.model.clearUser();
    this.props.model.didUpdate();
  }

  onObjectQuery(e) {
    e.stopPropagation();
    this.props.model.setObjectQuery(e.target.value);
    this.props.model.didUpdate();
  }

  onSelectObject(obj) {
    this.props.model.spinFor(this.props.model.selectObject(obj));
    this.props.model.didUpdate();
  }

  onClearObject() {
    this.props.model.clearObject();
    this.props.model.didUpdate();
  }

  onSelectProfile(e) {
    this.props.model.spinFor(this.props.model.selectProfile(e.target.value));
    this.props.model.didUpdate();
  }

  onProfileParentChange(e) {
    if (e.target.value) {
      this.props.model.spinFor(this.props.model.addProfileParent(e.target.value));
    }
    e.target.value = "";
    this.props.model.didUpdate();
  }

  onPermSetQuery(e) {
    e.stopPropagation();
    this.props.model.setPermSetQuery(e.target.value);
    this.props.model.didUpdate();
  }

  onAddPermSet(parent) {
    this.props.model.spinFor(this.props.model.addParent(parent));
    this.props.model.didUpdate();
  }

  onSelectScopeParent(parent) {
    this.props.model.spinFor(this.props.model.selectScopeParent(parent));
    this.props.model.didUpdate();
  }

  onRemoveParent(parentId) {
    this.props.model.spinFor(this.props.model.removeParent(parentId));
    this.props.model.didUpdate();
  }

  onFieldFilter(e) {
    this.props.model.fieldFilter = e.target.value;
    this.props.model.didUpdate();
  }

  onObjectFilter(e) {
    this.props.model.objectFilter = e.target.value;
    this.props.model.didUpdate();
  }

  onPermFilter(e) {
    this.props.model.permFilter = e.target.value;
    this.props.model.didUpdate();
  }

  onToggleHideNoAccess(e) {
    this.props.model.hideNoAccess = e.target.checked;
    this.props.model.didUpdate();
  }

  onToggleHideNonPermissionable(e) {
    this.props.model.hideNonPermissionable = e.target.checked;
    this.props.model.didUpdate();
  }

  onToggleHideUngranted(e) {
    this.props.model.hideUngrantedUserPerms = e.target.checked;
    this.props.model.didUpdate();
  }

  onExportCsv() {
    this.props.model.exportCsv();
  }

  onCopyCsv() {
    this.props.model.copyCsv();
  }

  renderDropdown(items, onPick, labelFn, keyFn) {
    if (!items.length) {
      return null;
    }
    return h("div", {className: "pm-dropdown", role: "listbox"},
      items.map(item =>
        h("button", {
          type: "button",
          key: keyFn(item),
          onClick: () => onPick(item)
        }, labelFn(item))
      )
    );
  }

  renderUserPicker(model) {
    return h("div", {className: "slds-form-element"},
      h("label", {className: "slds-form-element__label", htmlFor: "pm-user"}, "User"),
      h("div", {className: "slds-form-element__control pm-relative", onClick: e => e.stopPropagation()},
        h("div", {className: "slds-grid slds-gutters_xx-small"},
          h("div", {className: "slds-col"},
            h("input", {
              id: "pm-user",
              "data-testid": "pm-user-input",
              className: "slds-input",
              type: "search",
              placeholder: "Search name, username, email, or alias",
              value: model.userQuery,
              onChange: this.onUserQuery,
              onFocus: this.onUserFocus,
              onKeyDown: this.onUserKeyDown,
              autoComplete: "off"
            })
          ),
          h("div", {className: "slds-col slds-grow-none"},
            h("button", {
              type: "button",
              className: "slds-button slds-button_neutral",
              "data-testid": "pm-select-me",
              onClick: this.onSelectMe
            }, "Me")
          )
        ),
        h("label", {className: "slds-checkbox slds-m-top_xx-small"},
          h("input", {type: "checkbox", checked: model.activeUsersOnly, onChange: this.onToggleActiveOnly}),
          h("span", {className: "slds-checkbox_faux"}),
          h("span", {className: "slds-form-element__label"}, "Active only")
        ),
        model.selectedUser
          ? h("div", {className: "pm-selected-chip"},
            h("span", {className: "slds-badge", "data-testid": "pm-selected-user"}, model.selectedUser.Username || model.selectedUser.Name),
            h("button", {className: "slds-button slds-button_neutral slds-button_small", onClick: this.onClearUser, type: "button"}, "Clear")
          )
          : null,
        model.showUserResults && model.userResults.length
          ? h("div", {className: "pm-dropdown", role: "listbox", "data-testid": "pm-user-dropdown"},
            !model.userQuery.trim()
              ? h("div", {className: "pm-dropdown-hint"}, "Recent")
              : null,
            model.userResults.map((user, index) =>
              h("button", {
                type: "button",
                key: user.Id,
                className: index === model.userHighlight ? "pm-dropdown-active" : "",
                onClick: () => this.onSelectUser(user)
              },
              h("div", {className: "pm-user-name"}, user.Name + (user.IsActive ? "" : " (Inactive)")),
              h("div", {className: "pm-user-meta"},
                (user.Username || "")
                + (user.Alias ? " · " + user.Alias : "")
                + (user.Profile && user.Profile.Name ? " · " + user.Profile.Name : "")
              )
              )
            )
          )
          : null
      )
    );
  }

  renderObjectPicker(model) {
    return h("div", {className: "slds-form-element"},
      h("label", {className: "slds-form-element__label", htmlFor: "pm-object"}, "Object"),
      h("div", {className: "slds-form-element__control pm-relative", onClick: e => e.stopPropagation()},
        h("input", {
          id: "pm-object",
          "data-testid": "pm-object-input",
          className: "slds-input",
          type: "search",
          placeholder: model.hasSubject() ? "Optional. Pick an object for FLS" : "Search objects",
          value: model.objectQuery,
          onChange: this.onObjectQuery,
          onFocus: this.onObjectQuery
        }),
        model.selectedObject
          ? h("div", {className: "pm-selected-chip"},
            h("span", {className: "slds-badge", "data-testid": "pm-selected-object"}, model.selectedObject.name),
            h("button", {className: "slds-button slds-button_neutral slds-button_small", onClick: this.onClearObject, type: "button"}, "Clear")
          )
          : null,
        model.showObjectResults && model.objectResults.length
          ? this.renderDropdown(
            model.objectResults,
            this.onSelectObject,
            obj => obj.label + " (" + obj.name + ")",
            obj => obj.name
          )
          : null
      )
    );
  }

  renderProfilePicker(model) {
    return h("div", {className: "slds-form-element"},
      h("label", {className: "slds-form-element__label", htmlFor: "pm-profile"}, "Profile"),
      h("div", {className: "slds-form-element__control"},
        h("select", {
          id: "pm-profile",
          "data-testid": "pm-profile-select",
          className: "slds-select",
          value: model.selectedProfile && model.selectedProfile.kind === "profile" ? model.selectedProfile.id : "",
          onChange: this.onSelectProfile
        },
        h("option", {value: ""}, "Select a profile"),
        model.profiles.map(profile =>
          h("option", {key: profile.id, value: profile.id}, profile.label)
        )
        )
      )
    );
  }

  renderScopeSearch(model) {
    return h("div", {className: "slds-form-element"},
      h("label", {className: "slds-form-element__label", htmlFor: "pm-scope-ps"}, "Permission set"),
      h("div", {className: "slds-form-element__control pm-relative", onClick: e => e.stopPropagation()},
        h("input", {
          id: "pm-scope-ps",
          "data-testid": "pm-scope-ps-input",
          className: "slds-input",
          type: "search",
          placeholder: "Search a permission set instead of a profile",
          value: model.permSetQuery,
          onChange: this.onPermSetQuery,
          onFocus: this.onPermSetQuery
        }),
        model.selectedProfile && model.selectedProfile.kind !== "profile"
          ? h("div", {className: "pm-selected-chip"},
            h("span", {className: "slds-badge"}, parentKindLabel(model.selectedProfile.kind) + ": " + model.selectedProfile.label)
          )
          : null,
        model.showPermSetResults && model.permSetResults.length
          ? this.renderDropdown(
            model.permSetResults,
            this.onSelectScopeParent,
            parent => parent.label,
            parent => parent.id
          )
          : null
      )
    );
  }

  renderParentPicker(model) {
    return h("div", {"data-testid": "pm-parent-picker"},
      h("div", {className: "slds-grid slds-gutters_small slds-wrap"},
        h("div", {className: "slds-col slds-size_1-of-1 slds-medium-size_1-of-2"},
          h("div", {className: "slds-form-element"},
            h("label", {className: "slds-form-element__label", htmlFor: "pm-add-profile"}, "Add profile"),
            h("div", {className: "slds-form-element__control"},
              h("select", {id: "pm-add-profile", className: "slds-select", defaultValue: "", onChange: this.onProfileParentChange},
                h("option", {value: ""}, "Add a profile column"),
                model.profiles.map(profile =>
                  h("option", {key: profile.id, value: profile.id}, profile.label)
                )
              )
            )
          )
        ),
        h("div", {className: "slds-col slds-size_1-of-1 slds-medium-size_1-of-2"},
          h("div", {className: "slds-form-element"},
            h("label", {className: "slds-form-element__label", htmlFor: "pm-add-ps"}, "Add permission set"),
            h("div", {className: "slds-form-element__control pm-relative", onClick: e => e.stopPropagation()},
              h("input", {
                id: "pm-add-ps",
                className: "slds-input",
                type: "search",
                placeholder: "Search permission sets",
                value: model.permSetQuery,
                onChange: this.onPermSetQuery,
                onFocus: this.onPermSetQuery
              }),
              model.showPermSetResults && model.permSetResults.length
                ? this.renderDropdown(
                  model.permSetResults,
                  this.onAddPermSet,
                  parent => parent.label,
                  parent => parent.id
                )
                : null
            )
          )
        )
      ),
      model.selectedParents.length
        ? h("div", {className: "slds-m-top_x-small"},
          model.selectedParents.map(parent =>
            h("span", {key: parent.id, className: "slds-badge slds-m-right_xx-small slds-m-bottom_xx-small"},
              parentKindLabel(parent.kind) + ": " + parent.label + " ",
              h("button", {
                type: "button",
                className: "slds-button slds-button_icon slds-button_icon-x-small",
                title: "Remove",
                onClick: () => this.onRemoveParent(parent.id)
              }, "×")
            )
          )
        )
        : null
    );
  }

  renderSummary(model) {
    if (!model.summary) {
      return null;
    }
    const badges = [];
    if (model.summary.viewAllData) {
      badges.push(h("span", {key: "vad", className: "slds-badge slds-theme_warning"}, "View All Data Yes"));
    }
    if (model.summary.modifyAllData) {
      badges.push(h("span", {key: "mad", className: "slds-badge slds-theme_warning"}, "Modify All Data Yes"));
    }
    if (model.viewKind() === "compare") {
      badges.push(h("span", {key: "diff", className: "slds-badge"}, String(model.summary.objectCount) + " object diffs"));
    }
    if (!badges.length && !model.summary.viewAllData && !model.summary.modifyAllData) {
      badges.push(h("span", {key: "vad-no", className: "slds-badge"}, "View All Data No"));
    }
    return h("div", {className: "pm-result-badges", "data-testid": "pm-summary"}, badges);
  }

  renderToolbar(model) {
    return h("div", {className: "slds-button-group"},
      h("button", {
        type: "button",
        className: "slds-button slds-button_neutral",
        "data-testid": "pm-copy-csv",
        disabled: !model.hasExport(),
        onClick: this.onCopyCsv
      }, "Copy CSV"),
      h("button", {
        type: "button",
        className: "slds-button slds-button_neutral",
        "data-testid": "pm-export-csv",
        disabled: !model.hasExport(),
        onClick: this.onExportCsv
      }, "Download CSV")
    );
  }

  renderSections(model) {
    return h("div", {className: "slds-tabs_default slds-m-top_small", "data-testid": "pm-sections"},
      h("ul", {className: "slds-tabs_default__nav", role: "tablist"},
        SECTIONS.map(item =>
          h("li", {
            key: item.key,
            className: "slds-tabs_default__item" + (model.section === item.key ? " slds-is-active" : ""),
            title: item.label,
            role: "presentation"
          },
          h("a", {
            className: "slds-tabs_default__link",
            href: "#",
            role: "tab",
            "data-testid": "pm-section-" + item.key,
            "aria-selected": model.section === item.key ? "true" : "false",
            onClick: e => {
              e.preventDefault();
              this.onSectionChange(item.key);
            }
          }, item.label)
          )
        )
      )
    );
  }

  renderObjectTable(model) {
    const rows = model.filteredObjectRows();
    if (!model.canLoad()) {
      return h("p", {"data-testid": "pm-empty"}, this.emptyMessage(model));
    }
    if (!rows.length) {
      return h("p", {"data-testid": "pm-empty"}, "No object permissions match the filter.");
    }
    const parents = model.parents;
    return h("div", {},
      h("div", {className: "slds-grid slds-grid_align-spread slds-grid_vertical-align-center slds-m-bottom_x-small slds-wrap"},
        h("input", {
          className: "slds-input pm-filter",
          type: "search",
          "data-testid": "pm-object-filter",
          placeholder: "Filter objects",
          value: model.objectFilter,
          onChange: this.onObjectFilter
        }),
        h("label", {className: "slds-checkbox_toggle"},
          h("span", {className: "slds-form-element__label"}, "Hide no access"),
          h("input", {type: "checkbox", checked: model.hideNoAccess, onChange: this.onToggleHideNoAccess}),
          h("span", {className: "slds-checkbox_faux_container"},
            h("span", {className: "slds-checkbox_faux"}),
            h("span", {className: "slds-checkbox_on"}, "On"),
            h("span", {className: "slds-checkbox_off"}, "Off")
          )
        )
      ),
      h("p", {className: "slds-text-body_small slds-m-bottom_x-small"}, rows.length + " of " + model.objectRows.length + " objects"),
      h("div", {className: "pm-table-wrap"},
        h("table", {className: "slds-table slds-table_cell-buffer slds-table_bordered slds-table_striped", "data-testid": "pm-ols-table"},
          h("thead", {},
            h("tr", {},
              h("th", {scope: "col", className: "pm-sticky-corner"}, "Object"),
              h("th", {scope: "col"}, "Label"),
              parents.map(parent =>
                h("th", {key: parent.id, scope: "col", colSpan: OLS_KEYS.length}, parent.label)
              )
            ),
            h("tr", {className: "pm-subhead"},
              h("th", {scope: "col", className: "pm-sticky-corner"}, ""),
              h("th", {scope: "col"}, ""),
              parents.flatMap(parent => OLS_KEYS.map(item =>
                h("th", {key: parent.id + "-" + item.key, scope: "col"}, item.label)
              ))
            )
          ),
          h("tbody", {},
            rows.map(row =>
              h("tr", {key: row.sobject},
                h("th", {scope: "row"}, row.sobject),
                h("td", {}, row.label),
                parents.flatMap(parent => {
                  const ols = (row.byParent && row.byParent[parent.id]) || {};
                  return OLS_KEYS.map(item =>
                    h("td", {key: parent.id + "-" + item.key, title: sourceText(row.sources[item.key])}, accessCell(!!ols[item.key], false))
                  );
                })
              )
            )
          )
        )
      )
    );
  }

  renderFlsTable(model) {
    if (!model.selectedObject) {
      return h("p", {"data-testid": "pm-empty"}, "Pick an object to see field permissions.");
    }
    if (!model.matrix) {
      return h("p", {"data-testid": "pm-empty"}, this.emptyMessage(model));
    }
    const rows = model.filteredFls();
    const parents = model.parents;
    return h("div", {},
      h("div", {className: "slds-grid slds-wrap slds-grid_vertical-align-center slds-m-bottom_x-small"},
        h("input", {
          className: "slds-input pm-filter slds-m-right_small",
          type: "search",
          "data-testid": "pm-field-filter",
          placeholder: "Filter fields",
          value: model.fieldFilter,
          onChange: this.onFieldFilter
        }),
        h("label", {className: "slds-checkbox_toggle slds-m-right_small"},
          h("span", {className: "slds-form-element__label"}, "Hide no access"),
          h("input", {type: "checkbox", checked: model.hideNoAccess, onChange: this.onToggleHideNoAccess}),
          h("span", {className: "slds-checkbox_faux_container"},
            h("span", {className: "slds-checkbox_faux"}),
            h("span", {className: "slds-checkbox_on"}, "On"),
            h("span", {className: "slds-checkbox_off"}, "Off")
          )
        ),
        h("label", {className: "slds-checkbox_toggle"},
          h("span", {className: "slds-form-element__label"}, "Hide non-permissionable"),
          h("input", {type: "checkbox", checked: model.hideNonPermissionable, onChange: this.onToggleHideNonPermissionable}),
          h("span", {className: "slds-checkbox_faux_container"},
            h("span", {className: "slds-checkbox_faux"}),
            h("span", {className: "slds-checkbox_on"}, "On"),
            h("span", {className: "slds-checkbox_off"}, "Off")
          )
        )
      ),
      h("p", {className: "slds-text-body_small slds-m-bottom_x-small"}, rows.length + " of " + model.matrix.fls.length + " fields"),
      h("div", {className: "pm-table-wrap"},
        h("table", {className: "slds-table slds-table_cell-buffer slds-table_bordered slds-table_striped", "data-testid": "pm-fls-table"},
          h("thead", {},
            h("tr", {key: "h1"},
              h("th", {scope: "col", className: "pm-sticky-corner"}, "Field"),
              h("th", {scope: "col"}, "Label"),
              parents.map(parent =>
                h("th", {key: parent.id, scope: "col", colSpan: 2}, parent.label)
              )
            ),
            h("tr", {key: "h2", className: "pm-subhead"},
              h("th", {scope: "col", className: "pm-sticky-corner"}, ""),
              h("th", {scope: "col"}, ""),
              parents.flatMap(parent => [
                h("th", {key: parent.id + "-r", scope: "col"}, "Read"),
                h("th", {key: parent.id + "-e", scope: "col"}, "Edit")
              ])
            )
          ),
          h("tbody", {},
            rows.map(field =>
              h("tr", {key: field.name},
                h("th", {scope: "row"}, field.name),
                h("td", {}, field.label),
                parents.flatMap(parent => {
                  const cell = (field.byParent && field.byParent[parent.id]) || {read: false, edit: false};
                  return [
                    h("td", {key: parent.id + "-r"}, accessCell(cell.read, field.alwaysRead)),
                    h("td", {key: parent.id + "-e"}, accessCell(cell.edit, field.alwaysEdit))
                  ];
                })
              )
            )
          )
        )
      )
    );
  }

  renderUserPermTable(model) {
    if (!model.canLoad()) {
      return h("p", {"data-testid": "pm-empty"}, this.emptyMessage(model));
    }
    const rows = model.filteredUserPerms();
    return h("div", {},
      h("div", {className: "slds-grid slds-grid_vertical-align-center slds-m-bottom_x-small slds-wrap"},
        h("input", {
          className: "slds-input pm-filter slds-m-right_small",
          type: "search",
          "data-testid": "pm-perm-filter",
          placeholder: "Filter user permissions",
          value: model.permFilter,
          onChange: this.onPermFilter
        }),
        h("label", {className: "slds-checkbox_toggle"},
          h("span", {className: "slds-form-element__label"}, "Granted only"),
          h("input", {type: "checkbox", checked: model.hideUngrantedUserPerms, onChange: this.onToggleHideUngranted}),
          h("span", {className: "slds-checkbox_faux_container"},
            h("span", {className: "slds-checkbox_faux"}),
            h("span", {className: "slds-checkbox_on"}, "On"),
            h("span", {className: "slds-checkbox_off"}, "Off")
          )
        )
      ),
      h("p", {className: "slds-text-body_small slds-m-bottom_x-small"}, rows.length + " of " + model.userPerms.length + " user permissions"),
      rows.length
        ? h("div", {className: "pm-table-wrap"},
          h("table", {className: "slds-table slds-table_cell-buffer slds-table_bordered slds-table_striped", "data-testid": "pm-userperm-table"},
            h("thead", {},
              h("tr", {},
                h("th", {scope: "col"}, "Permission"),
                h("th", {scope: "col"}, "API name"),
                model.parents.map(parent => h("th", {key: parent.id, scope: "col"}, parent.label))
              )
            ),
            h("tbody", {},
              rows.map(perm =>
                h("tr", {key: perm.key},
                  h("th", {scope: "row"}, perm.label),
                  h("td", {}, perm.key),
                  model.parents.map(parent =>
                    h("td", {key: parent.id}, accessCell(!!(perm.byParent && perm.byParent[parent.id]), false))
                  )
                )
              )
            )
          )
        )
        : h("p", {"data-testid": "pm-empty"}, "No user permissions match the filter.")
    );
  }

  renderCustomPermTable(model) {
    if (!model.canLoad()) {
      return h("p", {"data-testid": "pm-empty"}, this.emptyMessage(model));
    }
    const rows = model.filteredCustomPerms();
    return h("div", {},
      h("input", {
        className: "slds-input pm-filter slds-m-bottom_x-small",
        type: "search",
        placeholder: "Filter custom permissions",
        value: model.permFilter,
        onChange: this.onPermFilter
      }),
      rows.length
        ? h("div", {className: "pm-table-wrap"},
          h("table", {className: "slds-table slds-table_cell-buffer slds-table_bordered slds-table_striped", "data-testid": "pm-customperm-table"},
            h("thead", {},
              h("tr", {},
                h("th", {scope: "col"}, "Label"),
                h("th", {scope: "col"}, "API name"),
                model.parents.map(parent => h("th", {key: parent.id, scope: "col"}, parent.label))
              )
            ),
            h("tbody", {},
              rows.map(perm =>
                h("tr", {key: perm.key},
                  h("th", {scope: "row"}, perm.label),
                  h("td", {}, perm.name),
                  model.parents.map(parent =>
                    h("td", {key: parent.id}, accessCell(!!(perm.byParent && perm.byParent[parent.id]), false))
                  )
                )
              )
            )
          )
        )
        : h("p", {"data-testid": "pm-empty"}, "No custom permissions granted.")
    );
  }

  emptyMessage(model) {
    if (model.compareEnabled && !model.compareRight) {
      return "Pick a left and right user, profile, or permission set to see what differs.";
    }
    if (model.subjectKind === "user") {
      return "Select a user to see effective object access, user permissions, and custom permissions.";
    }
    return "Select a profile or permission set to see its object, user, and custom permissions.";
  }

  renderCompareSide(model, side) {
    const kind = side === "left" ? model.compareLeftKind : model.compareRightKind;
    const query = side === "left" ? model.compareLeftQuery : model.compareRightQuery;
    const results = side === "left" ? model.compareResultsLeft : model.compareResultsRight;
    const show = side === "left" ? model.showCompareResultsLeft : model.showCompareResultsRight;
    const selected = side === "left" ? model.compareLeft : model.compareRight;
    const inputId = "pm-compare-" + side;
    return h("div", {className: "slds-form-element", "data-testid": "pm-compare-" + side},
      h("label", {className: "slds-form-element__label"}, side === "left" ? "Left" : "Compare with"),
      h("div", {className: "slds-form-element__control"},
        h("div", {className: "slds-radio_button-group slds-m-bottom_xx-small"},
          COMPARE_KINDS.map(item =>
            h("span", {key: item.key, className: "slds-button slds-radio_button"},
              h("input", {
                type: "radio",
                id: inputId + "-kind-" + item.key,
                name: inputId + "-kind",
                checked: kind === item.key,
                onChange: () => this.onCompareKind(side, item.key)
              }),
              h("label", {className: "slds-radio_button__label", htmlFor: inputId + "-kind-" + item.key},
                h("span", {className: "slds-radio_faux"}, item.label)
              )
            )
          )
        ),
        kind === "profile"
          ? h("select", {
            className: "slds-select",
            value: selected && selected.id ? selected.id : "",
            onChange: e => this.onCompareProfile(side, e)
          },
          h("option", {value: ""}, "Select a profile"),
          model.profiles.map(profile => h("option", {key: profile.id, value: profile.id}, profile.label))
          )
          : h("div", {className: "pm-relative", onClick: e => e.stopPropagation()},
            h("input", {
              id: inputId,
              className: "slds-input",
              type: "search",
              placeholder: kind === "user" ? "Search users" : "Search permission sets",
              value: query,
              onChange: e => this.onCompareQuery(side, e)
            }),
            selected
              ? h("div", {className: "pm-selected-chip"},
                h("span", {className: "slds-badge"}, selected.label || selected.Name || selected.Username)
              )
              : null,
            show && results.length
              ? h("div", {className: "pm-dropdown", role: "listbox"},
                results.map(item =>
                  h("button", {
                    type: "button",
                    key: item.Id || item.id,
                    onClick: () => this.onSelectCompareSubject(side, item)
                  }, item.Name || item.label)
                )
              )
              : null
          )
      )
    );
  }

  renderBody(model) {
    if (model.viewKind() === "compare") {
      if (model.section === "fields") {
        return this.renderFlsDiffTable(model);
      }
      if (model.section === "userPerms") {
        return this.renderUserPermDiffTable(model);
      }
      if (model.section === "customPerms") {
        return this.renderCustomPermDiffTable(model);
      }
      return this.renderObjectDiffTable(model);
    }
    if (model.section === "fields") {
      return this.renderFlsTable(model);
    }
    if (model.section === "userPerms") {
      return this.renderUserPermTable(model);
    }
    if (model.section === "customPerms") {
      return this.renderCustomPermTable(model);
    }
    return this.renderObjectTable(model);
  }

  renderDiffToolbar(model) {
    return h("label", {className: "slds-checkbox_toggle slds-m-bottom_x-small"},
      h("span", {className: "slds-form-element__label"}, "Differences only"),
      h("input", {
        type: "checkbox",
        checked: model.hideUnchanged,
        onChange: this.onToggleHideUnchanged,
        "data-testid": "pm-diff-only"
      }),
      h("span", {className: "slds-checkbox_faux_container"},
        h("span", {className: "slds-checkbox_faux"}),
        h("span", {className: "slds-checkbox_on"}, "On"),
        h("span", {className: "slds-checkbox_off"}, "Off")
      )
    );
  }

  renderObjectDiffTable(model) {
    if (!model.canLoad()) {
      return h("p", {"data-testid": "pm-empty"}, this.emptyMessage(model));
    }
    const rows = model.filteredObjectDiffs();
    const leftLabel = model.compareLabel("left");
    const rightLabel = model.compareLabel("right");
    return h("div", {},
      this.renderDiffToolbar(model),
      h("p", {className: "slds-text-body_small slds-m-bottom_x-small"}, rows.length + " of " + model.objectDiffs.length + " objects"),
      rows.length
        ? h("div", {className: "pm-table-wrap"},
          h("table", {className: "slds-table slds-table_cell-buffer slds-table_bordered slds-table_striped", "data-testid": "pm-diff-table"},
            h("thead", {},
              h("tr", {},
                h("th", {scope: "col"}, "Object"),
                OLS_KEYS.map(item => h("th", {key: item.key, scope: "col"}, item.label))
              ),
              h("tr", {className: "pm-subhead"},
                h("th", {scope: "col"}, ""),
                OLS_KEYS.map(item => h("th", {key: item.key + "-lr", scope: "col"}, leftLabel + " / " + rightLabel))
              )
            ),
            h("tbody", {},
              rows.map(row =>
                h("tr", {key: row.sobject, className: row.changed ? "pm-row-diff" : ""},
                  h("th", {scope: "row"}, row.sobject),
                  OLS_KEYS.map(item =>
                    h("td", {key: item.key, className: !!row.left[item.key] !== !!row.right[item.key] ? "pm-cell-diff" : ""},
                      accessCell(row.left[item.key], false),
                      " / ",
                      accessCell(row.right[item.key], false)
                    )
                  )
                )
              )
            )
          )
        )
        : h("p", {"data-testid": "pm-empty"}, "No object differences match the filter.")
    );
  }

  renderUserPermDiffTable(model) {
    if (!model.canLoad()) {
      return h("p", {"data-testid": "pm-empty"}, this.emptyMessage(model));
    }
    const rows = model.filteredUserPermDiffs();
    return h("div", {},
      this.renderDiffToolbar(model),
      rows.length
        ? h("div", {className: "pm-table-wrap"},
          h("table", {className: "slds-table slds-table_cell-buffer slds-table_bordered slds-table_striped", "data-testid": "pm-diff-userperms"},
            h("thead", {},
              h("tr", {},
                h("th", {scope: "col"}, "Permission"),
                h("th", {scope: "col"}, model.compareLabel("left")),
                h("th", {scope: "col"}, model.compareLabel("right"))
              )
            ),
            h("tbody", {},
              rows.map(row =>
                h("tr", {key: row.key, className: row.changed ? "pm-row-diff" : ""},
                  h("th", {scope: "row"}, row.label),
                  h("td", {}, accessCell(row.leftGranted, false)),
                  h("td", {}, accessCell(row.rightGranted, false))
                )
              )
            )
          )
        )
        : h("p", {"data-testid": "pm-empty"}, "No user permission differences.")
    );
  }

  renderCustomPermDiffTable(model) {
    if (!model.canLoad()) {
      return h("p", {"data-testid": "pm-empty"}, this.emptyMessage(model));
    }
    const rows = model.filteredCustomPermDiffs();
    return h("div", {},
      this.renderDiffToolbar(model),
      rows.length
        ? h("div", {className: "pm-table-wrap"},
          h("table", {className: "slds-table slds-table_cell-buffer slds-table_bordered slds-table_striped", "data-testid": "pm-diff-customperms"},
            h("thead", {},
              h("tr", {},
                h("th", {scope: "col"}, "Permission"),
                h("th", {scope: "col"}, model.compareLabel("left")),
                h("th", {scope: "col"}, model.compareLabel("right"))
              )
            ),
            h("tbody", {},
              rows.map(row =>
                h("tr", {key: row.key, className: row.changed ? "pm-row-diff" : ""},
                  h("th", {scope: "row"}, row.label || row.name),
                  h("td", {}, accessCell(row.leftGranted, false)),
                  h("td", {}, accessCell(row.rightGranted, false))
                )
              )
            )
          )
        )
        : h("p", {"data-testid": "pm-empty"}, "No custom permission differences.")
    );
  }

  renderFlsDiffTable(model) {
    if (!model.selectedObject) {
      return h("p", {"data-testid": "pm-empty"}, "Pick an object to compare field permissions.");
    }
    if (!model.canLoad()) {
      return h("p", {"data-testid": "pm-empty"}, this.emptyMessage(model));
    }
    const rows = model.filteredFlsDiffs();
    return h("div", {},
      this.renderDiffToolbar(model),
      rows.length
        ? h("div", {className: "pm-table-wrap"},
          h("table", {className: "slds-table slds-table_cell-buffer slds-table_bordered slds-table_striped", "data-testid": "pm-diff-fls"},
            h("thead", {},
              h("tr", {},
                h("th", {scope: "col"}, "Field"),
                h("th", {scope: "col"}, model.compareLabel("left") + " Read"),
                h("th", {scope: "col"}, model.compareLabel("left") + " Edit"),
                h("th", {scope: "col"}, model.compareLabel("right") + " Read"),
                h("th", {scope: "col"}, model.compareLabel("right") + " Edit")
              )
            ),
            h("tbody", {},
              rows.map(row =>
                h("tr", {key: row.name, className: row.changed ? "pm-row-diff" : ""},
                  h("th", {scope: "row"}, row.name),
                  h("td", {className: row.leftRead !== row.rightRead ? "pm-cell-diff" : ""}, accessCell(row.leftRead, row.alwaysRead)),
                  h("td", {className: row.leftEdit !== row.rightEdit ? "pm-cell-diff" : ""}, accessCell(row.leftEdit, row.alwaysEdit)),
                  h("td", {className: row.leftRead !== row.rightRead ? "pm-cell-diff" : ""}, accessCell(row.rightRead, row.alwaysRead)),
                  h("td", {className: row.leftEdit !== row.rightEdit ? "pm-cell-diff" : ""}, accessCell(row.rightEdit, row.alwaysEdit))
                )
              )
            )
          )
        )
        : h("p", {"data-testid": "pm-empty"}, "No field differences.")
    );
  }

  renderOrgModal(model) {
    if (!model.orgExport.open) {
      return null;
    }
    const exp = model.orgExport;
    return h("div", {},
      h("div", {className: "slds-modal slds-fade-in-open", role: "dialog", "aria-modal": "true", "data-testid": "pm-org-modal"},
        h("div", {className: "slds-modal__container"},
          h("button", {className: "slds-button slds-button_icon slds-modal__close", onClick: this.onCloseOrgExport, type: "button"},
            h("svg", {className: "slds-button__icon slds-button__icon_large", "aria-hidden": "true"},
              h("use", {xlinkHref: "symbols.svg#close"})
            )
          ),
          h("div", {className: "slds-modal__header"},
            h("h2", {className: "slds-modal__title"}, "Download org matrix")
          ),
          h("div", {className: "slds-modal__content slds-p-around_medium"},
            exp.error
              ? h("div", {className: "slds-notify slds-notify_alert slds-alert_error slds-m-bottom_small"}, exp.error)
              : null,
            h("div", {className: "slds-form-element"},
              h("label", {className: "slds-form-element__label"}, "Objects"),
              h("div", {className: "pm-org-objects"},
                exp.objects.map(name =>
                  h("span", {key: name, className: "slds-badge"},
                    name + " ",
                    h("button", {type: "button", className: "slds-button slds-button_icon slds-button_icon-x-small", onClick: () => this.onRemoveOrgObject(name)}, "×")
                  )
                )
              ),
              h("div", {className: "slds-form-element__control pm-relative", onClick: e => e.stopPropagation()},
                h("input", {
                  className: "slds-input",
                  type: "search",
                  placeholder: "Add an object",
                  value: exp.objectQuery,
                  onChange: this.onOrgObjectQuery
                }),
                exp.objectResults.length
                  ? this.renderDropdown(exp.objectResults, obj => this.onAddOrgObject(obj.name), obj => obj.label + " (" + obj.name + ")", obj => obj.name)
                  : null
              )
            ),
            h("div", {className: "slds-m-top_small"},
              h("label", {className: "slds-checkbox"},
                h("input", {type: "checkbox", checked: exp.includeProfile, onChange: e => this.onOrgKind("includeProfile", e)}),
                h("span", {className: "slds-checkbox_faux"}),
                h("span", {className: "slds-form-element__label"}, "Profile")
              ),
              h("label", {className: "slds-checkbox slds-m-left_small"},
                h("input", {type: "checkbox", checked: exp.includePermissionSet, onChange: e => this.onOrgKind("includePermissionSet", e)}),
                h("span", {className: "slds-checkbox_faux"}),
                h("span", {className: "slds-form-element__label"}, "Permission set")
              ),
              h("label", {className: "slds-checkbox slds-m-left_small"},
                h("input", {type: "checkbox", checked: exp.includeGroup, onChange: e => this.onOrgKind("includeGroup", e)}),
                h("span", {className: "slds-checkbox_faux"}),
                h("span", {className: "slds-form-element__label"}, "Permission set group")
              )
            ),
            h("div", {className: "slds-form-element slds-m-top_small"},
              h("label", {className: "slds-form-element__label", htmlFor: "pm-org-cap"}, "Grantor cap"),
              h("div", {className: "slds-form-element__control"},
                h("input", {id: "pm-org-cap", className: "slds-input", type: "number", min: "1", max: "2000", value: exp.cap, onChange: this.onOrgCap})
              )
            ),
            h("div", {className: "slds-box slds-theme_info slds-m-top_small"},
              "One row per profile or permission set that has object permissions for these objects. Not every user. Not sharing. Permission set groups appear as their calculated permission set. If the org exceeds the grantor cap, the file is truncated."
            )
          ),
          h("div", {className: "slds-modal__footer"},
            h("button", {type: "button", className: "slds-button slds-button_neutral", onClick: this.onCloseOrgExport}, "Cancel"),
            h("button", {
              type: "button",
              className: "slds-button slds-button_brand",
              "data-testid": "pm-org-download",
              disabled: exp.loading || !exp.objects.length,
              onClick: this.onOrgDownload
            }, exp.loading ? "Downloading…" : "Download CSV")
          )
        )
      ),
      h("div", {className: "slds-backdrop slds-backdrop_open"})
    );
  }

  render() {
    let {model} = this.props;
    return h("div", {"data-testid": "pm-page"},
      h(PageHeader, {
        pageTitle: "Permissions",
        orgName: model.orgName,
        sfLink: model.sfLink,
        sfHost: model.sfHost,
        spinnerCount: model.spinnerCount,
        ...model.userInfoModel.getProps(),
        utilityItems: [
          h("div", {
            key: "help-btn",
            className: "slds-builder-header__utilities-item slds-p-top_x-small slds-p-horizontal_x-small sfir-border-none"
          },
          h("button", {
            className: "slds-button slds-button_icon slds-button_icon-border-filled",
            title: "Permissions Help",
            onClick: this.onToggleHelp
          },
          h("svg", {className: "slds-button__icon", "aria-hidden": "true"},
            h("use", {xlinkHref: "symbols.svg#question"})
          )
          )
          )
        ]
      }),
      h("div", {className: "slds-m-top_xx-large sfir-page-container"},
        h("div", {className: "slds-card slds-m-around_medium"},
          h("div", {className: "slds-card__body slds-card__body_inner"},
            model.errorMessage
              ? h("div", {className: "slds-notify slds-notify_alert slds-alert_error slds-m-bottom_small", role: "alert", "data-testid": "pm-error"},
                h("span", {}, model.errorMessage)
              )
              : null,
            model.infoMessage
              ? h("div", {className: "slds-notify slds-notify_alert slds-alert_offline slds-m-bottom_small", role: "status", "data-testid": "pm-info"},
                h("span", {}, model.infoMessage)
              )
              : null,
            model.showHelp
              ? h("div", {className: "slds-box slds-theme_info slds-m-bottom_small"},
                "Shows profile, permission set, and permission set group access only. Does not include sharing rules, OWD, or record-level access. Field list is limited to fields you can describe. Permission set groups appear as the calculated group set."
              )
              : null,
            h("fieldset", {className: "slds-form-element slds-m-bottom_small"},
              h("legend", {className: "slds-form-element__legend slds-form-element__label"}, "Subject"),
              h("div", {className: "slds-form-element__control"},
                h("div", {className: "slds-radio_button-group", "data-testid": "pm-subject-kinds"},
                  SUBJECT_KINDS.map(item =>
                    h("span", {key: item.key, className: "slds-button slds-radio_button"},
                      h("input", {
                        type: "radio",
                        id: "pm-subject-kind-" + item.key,
                        name: "pm-subject-kind",
                        value: item.key,
                        "data-testid": "pm-subject-kind-" + item.key,
                        checked: model.subjectKind === item.key,
                        onChange: () => this.onSubjectKind(item.key)
                      }),
                      h("label", {className: "slds-radio_button__label", htmlFor: "pm-subject-kind-" + item.key},
                        h("span", {className: "slds-radio_faux"}, item.label)
                      )
                    )
                  )
                )
              )
            ),
            h("div", {className: "slds-grid slds-gutters_small slds-wrap"},
              model.subjectKind === "user"
                ? h("div", {className: "slds-col slds-size_1-of-1 slds-medium-size_1-of-2"}, this.renderUserPicker(model))
                : null,
              model.subjectKind === "profile"
                ? h("div", {className: "slds-col slds-size_1-of-1 slds-medium-size_1-of-2"}, this.renderProfilePicker(model))
                : null,
              model.subjectKind === "permissionSet"
                ? h("div", {className: "slds-col slds-size_1-of-1 slds-medium-size_1-of-2"}, this.renderScopeSearch(model))
                : null,
              model.compareEnabled
                ? h("div", {className: "slds-col slds-size_1-of-1 slds-medium-size_1-of-2"}, this.renderCompareSide(model, "right"))
                : null,
              h("div", {className: "slds-col slds-size_1-of-1 slds-medium-size_1-of-2"}, this.renderObjectPicker(model))
            ),
            h("div", {className: "slds-m-top_small slds-grid slds-gutters_small"},
              h("button", {
                type: "button",
                className: "slds-button slds-button_neutral",
                "data-testid": "pm-compare-toggle",
                onClick: this.onToggleCompare
              }, model.compareEnabled ? "Hide compare" : "Compare"),
              h("button", {
                type: "button",
                className: "slds-button slds-button_neutral",
                "data-testid": "pm-org-export",
                onClick: this.onOpenOrgExport
              }, "Download org matrix")
            ),
            model.canLoad() && model.viewKind() !== "compare"
              ? h("div", {className: "slds-m-top_small"}, this.renderParentPicker(model))
              : null,
            model.subjectKind === "user" && model.parents.length
              ? h("p", {className: "slds-text-body_small slds-m-top_small", "data-testid": "pm-assignments"},
                "Assignments: " + model.parents.map(parent => parentKindLabel(parent.kind) + ": " + parent.label).join(" · ")
              )
              : null
          )
        ),
        h("div", {className: "slds-card slds-m-around_medium"},
          h("div", {className: "slds-card__header"},
            h("div", {className: "slds-grid slds-grid_align-spread slds-grid_vertical-align-center slds-wrap slds-size_1-of-1"},
              h("h2", {className: "slds-card__header-title"}, model.viewKind() === "compare" ? "Compare" : "Effective access"),
              h("div", {className: "slds-grid slds-grid_vertical-align-center"},
                this.renderSummary(model),
                this.renderToolbar(model)
              )
            )
          ),
          h("div", {className: "slds-card__body slds-card__body_inner"},
            this.renderSections(model),
            h("div", {className: "slds-m-top_small", "data-testid": "pm-section-body"}, this.renderBody(model))
          )
        )
      ),
      this.renderOrgModal(model)
    );
  }
}

{
  let args = new URLSearchParams(location.search);
  let sfHost = args.get("host");
  let hash = new URLSearchParams(location.hash);
  if (!sfHost && hash) {
    const instanceUrl = hash.get("instance_url");
    if (instanceUrl) {
      sfHost = decodeURIComponent(instanceUrl).replace(/^https?:\/\//i, "");
    }
  }
  initButton(sfHost, true);
  sfConn.getSession(sfHost).then(() => {
    let root = document.getElementById("root");
    let model = new Model({sfHost, args});
    model.reactCallback = cb => {
      ReactDOM.render(h(App, {model}), root, cb);
    };
    ReactDOM.render(h(App, {model}), root);
  });
}
