/* =====================================================================
   admin/state.js - shared variables of the dashboard
   Variables that several dashboard modules change live in this object.
   ===================================================================== */

export const state = {
    bkF: 'All',   // Bookings tab: status filter (also set from Overview shortcuts)
    payF: 'All',
    bkRange: null,   // [from, to] days: set when a Reports card opens the Bookings tab (null = no period)
    bkSet: null,     // statuses a Reports card counts together, e.g. ['Confirmed', 'Active'] (null = just the tab)
    payRange: null,  // [from, to] days: set when a Reports card opens the Payments tab
    rnRange: null,   // [from, to] days: set when a Reports card opens the Rentals tab
    // Payments tab: status filter (also set from Overview shortcuts)
    // which "Past and closed" groups are open (open by default; the button in the group row still closes / reopens it)
    pastOpen: { bk: true, rn: true, pay: true }
};