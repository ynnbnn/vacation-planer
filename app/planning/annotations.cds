using PlannerService as service from '../../srv/planner-service';

annotate service.PlannedAbsences with @(
  UI.HeaderInfo          : {
    TypeName      : '{i18n>PlannedAbsence}',
    TypeNamePlural: '{i18n>PlannedAbsences}',
    Title         : {Value: type.name},
    Description   : {Value: note}
  },
  UI.SelectionFields     : [
    type_code,
    status_code,
    dateFrom,
    dateTo
  ],
  UI.LineItem            : [
    {
      Value            : dateFrom,
      ![@UI.Importance]: #High
    },
    {
      Value            : dateTo,
      ![@UI.Importance]: #High
    },
    {
      Value            : type_code,
      ![@UI.Importance]: #High
    },
    {
      Value            : workdays,
      ![@UI.Importance]: #Medium
    },
    {
      Value            : effectText,
      Criticality      : effectCriticality,
      ![@UI.Importance]: #High
    },
    {
      Value            : status_code,
      ![@UI.Importance]: #High
    },
    {
      Value            : kimaiText,
      ![@UI.Importance]: #Low
    },
    {
      Value            : note,
      ![@UI.Importance]: #Medium
    }
  ],
  UI.PresentationVariant : {
    SortOrder     : [{Property: dateFrom}],
    Visualizations: ['@UI.LineItem']
  },
  UI.HeaderFacets        : [{
    $Type : 'UI.ReferenceFacet',
    Target: '@UI.DataPoint#effect'
  }],
  UI.DataPoint #effect   : {
    Value      : effectText,
    Title      : '{i18n>Effect}',
    Criticality: effectCriticality
  },
  UI.Facets              : [
    {
      $Type : 'UI.ReferenceFacet',
      ID    : 'General',
      Label : '{i18n>General}',
      Target: '@UI.FieldGroup#General'
    },
    {
      $Type : 'UI.ReferenceFacet',
      ID    : 'Effect',
      Label : '{i18n>Effect}',
      Target: '@UI.FieldGroup#Effect'
    },
    {
      $Type : 'UI.ReferenceFacet',
      ID    : 'Kimai',
      Label : '{i18n>KimaiEntries}',
      Target: 'kimaiEntries/@UI.LineItem'
    },
    {
      $Type : 'UI.ReferenceFacet',
      ID    : 'Admin',
      Label : '{i18n>Administration}',
      Target: '@UI.FieldGroup#Admin'
    }
  ],
  // Von/Bis are entered via the period field (custom field in the manifest)
  UI.FieldGroup #General : {Data: [
    {Value: type_code},
    {Value: status_code},
    {Value: note}
  ]},
  UI.FieldGroup #Effect  : {Data: [
    {Value: kimaiText},
    {Value: workdays},
    {Value: kimaiDays},
    {Value: plannedDays},
    {
      Value      : effectText,
      Criticality: effectCriticality
    }
  ]},
  UI.FieldGroup #Admin   : {Data: [
    {Value: createdAt},
    {Value: modifiedAt}
  ]},
  // refresh computed fields while editing a draft
  Common.SideEffects #type : {
    SourceProperties: [
      type_code,
      status_code
    ],
    TargetProperties: [
      'kimaiText',
      'plannedDays',
      'effectText',
      'effectCriticality'
    ]
  },
  Common.SideEffects #range: {
    SourceProperties: [
      dateFrom,
      dateTo
    ],
    TargetProperties: [
      'workdays',
      'kimaiDays',
      'plannedDays',
      'effectText',
      'effectCriticality'
    ]
  }
);

annotate service.PlannedAbsences with {
  type              @Common: {
    Text                    : type.name,
    TextArrangement         : #TextOnly,
    ValueListWithFixedValues: true
  };
  status            @Common: {
    Text                    : status.name,
    TextArrangement         : #TextOnly,
    ValueListWithFixedValues: true
  };
  note              @UI.MultiLineText;
  effectCriticality @UI.Hidden;
  plannedDays       @Common.QuickInfo: '{i18n>PlannedDaysInfo}';
  kimaiDays         @Common.QuickInfo: '{i18n>KimaiDaysInfo}';
};

annotate service.AbsenceStatuses with {
  code @Common: {
    Text           : name,
    TextArrangement: #TextOnly
  };
};

annotate service.KimaiSyncEntries with @(UI.LineItem: [
  {Value: date},
  {Value: kimaiId},
  {Value: description},
  {Value: syncedAt}
]);

annotate service.AbsenceTypes with {
  code @Common: {
    Text           : name,
    TextArrangement: #TextOnly
  };
};
