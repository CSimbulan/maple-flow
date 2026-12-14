import { graphql } from "@/gql";

export const UserFields = graphql(`
  fragment UserFields on User {
    id
    name
    email
    image
  }
`);

export const TagFields = graphql(`
  fragment TagFields on Tag {
    id
    name
    color
  }
`);

export const CardFields = graphql(`
  fragment CardFields on Card {
    id
    title
    description
    tags {
      ...TagFields
    }
    priority
    dueDate
    position
    listId
    assignees {
      ...UserFields
    }
  }
`);

export const ListFields = graphql(`
  fragment ListFields on List {
    id
    title
    position
    color
    done
    cards {
      ...CardFields
    }
  }
`);

export const BoardTileFields = graphql(`
  fragment BoardTileFields on Board {
    id
    title
    background
    updatedAt
    viewerFavorite
    weekOf
  }
`);

/** A weekly board's schedule and where this week sits among its weeks. */
export const BoardWeekFields = graphql(`
  fragment BoardWeekFields on Board {
    id
    weekOf
    isPastWeek
    autoArchiveAt
    archivedAt
    weekly {
      weekday
      timeZone
      nextRefreshAt
    }
    currentWeek {
      id
    }
    seriesWeeks {
      id
      weekOf
      isPastWeek
      archivedAt
    }
  }
`);

export const BoardDetailQuery = graphql(`
  query BoardDetail($id: ID!) {
    board(id: $id) {
      id
      title
      background
      showViewers
      createdAt
      viewerCanManage
      viewerFavorite
      viewerInWorkspace
      project {
        id
        name
        workspace {
          id
          name
        }
      }
      owner {
        ...UserFields
      }
      members {
        ...UserFields
      }
      guests {
        ...UserFields
      }
      tags {
        ...TagFields
      }
      lists {
        ...ListFields
      }
      ...BoardWeekFields
    }
  }
`);

export const CreateBoardMutation = graphql(`
  mutation CreateBoard(
    $projectId: ID!
    $title: String!
    $background: String
    $builtInTemplate: String
    $savedTemplateId: ID
    $copyFromBoardId: ID
  ) {
    createBoard(
      projectId: $projectId
      title: $title
      background: $background
      builtInTemplate: $builtInTemplate
      savedTemplateId: $savedTemplateId
      copyFromBoardId: $copyFromBoardId
    ) {
      ...BoardTileFields
      project {
        id
        boards {
          ...BoardTileFields
        }
      }
    }
  }
`);

/** A template saved in a workspace (built-in ones come from src/lib/board-templates.ts). */
export const BoardTemplateFields = graphql(`
  fragment BoardTemplateFields on BoardTemplate {
    id
    name
    background
    createdAt
    viewerCanManage
    createdBy {
      ...UserFields
    }
    lists {
      title
      color
      done
    }
    tags {
      name
      color
    }
  }
`);

/** What Create Board offers besides the built-in templates: saved ones and boards to copy. */
export const BoardTemplateChoicesQuery = graphql(`
  query BoardTemplateChoices($projectId: ID!) {
    project(id: $projectId) {
      id
      boardTemplates {
        ...BoardTemplateFields
      }
    }
    moveTargets {
      id
      title
      background
      weekOf
      project {
        id
        name
        workspace {
          id
          name
        }
      }
    }
  }
`);

/** A board's lists and tags, to preview copying it in Create Board. */
export const BoardSetupQuery = graphql(`
  query BoardSetup($id: ID!) {
    board(id: $id) {
      id
      background
      lists {
        id
        title
        color
        done
      }
      tags {
        ...TagFields
      }
    }
  }
`);

export const WorkspaceTemplatesQuery = graphql(`
  query WorkspaceTemplates($id: ID!) {
    workspace(id: $id) {
      id
      boardTemplates {
        ...BoardTemplateFields
      }
    }
  }
`);

export const SaveBoardTemplateMutation = graphql(`
  mutation SaveBoardTemplate($boardId: ID!, $name: String!) {
    saveBoardTemplate(boardId: $boardId, name: $name) {
      ...BoardTemplateFields
    }
  }
`);

export const RenameBoardTemplateMutation = graphql(`
  mutation RenameBoardTemplate($id: ID!, $name: String!) {
    renameBoardTemplate(id: $id, name: $name) {
      id
      name
    }
  }
`);

export const DeleteBoardTemplateMutation = graphql(`
  mutation DeleteBoardTemplate($id: ID!) {
    deleteBoardTemplate(id: $id) {
      id
      boardTemplates {
        ...BoardTemplateFields
      }
    }
  }
`);

export const UpdateBoardMutation = graphql(`
  mutation UpdateBoard($id: ID!, $title: String, $background: String, $showViewers: Boolean) {
    updateBoard(id: $id, title: $title, background: $background, showViewers: $showViewers) {
      id
      title
      background
      showViewers
    }
  }
`);

export const SetWeeklyRefreshMutation = graphql(`
  mutation SetWeeklyRefresh($boardId: ID!, $enabled: Boolean!, $weekday: Int, $timeZone: String) {
    setWeeklyRefresh(boardId: $boardId, enabled: $enabled, weekday: $weekday, timeZone: $timeZone) {
      ...BoardWeekFields
      lists {
        id
        done
      }
    }
  }
`);

// The project page re-fetches when it opens, so the new board is all this needs.
export const StartNextWeekMutation = graphql(`
  mutation StartNextWeek($boardId: ID!) {
    startNextWeek(boardId: $boardId) {
      id
      weekOf
    }
  }
`);

export const RestoreBoardMutation = graphql(`
  mutation RestoreBoard($boardId: ID!) {
    restoreBoard(boardId: $boardId) {
      ...BoardWeekFields
    }
  }
`);

export const SetListDoneMutation = graphql(`
  mutation SetListDone($id: ID!, $done: Boolean!) {
    setListDone(id: $id, done: $done) {
      id
      lists {
        id
        done
      }
    }
  }
`);

export const DeleteBoardMutation = graphql(`
  mutation DeleteBoard($id: ID!) {
    deleteBoard(id: $id)
  }
`);

export const AddBoardMemberMutation = graphql(`
  mutation AddBoardMember($boardId: ID!, $email: String!) {
    addBoardMember(boardId: $boardId, email: $email) {
      id
      members {
        ...UserFields
      }
      guests {
        ...UserFields
      }
    }
  }
`);

export const RemoveBoardMemberMutation = graphql(`
  mutation RemoveBoardMember($boardId: ID!, $userId: ID!) {
    removeBoardMember(boardId: $boardId, userId: $userId) {
      id
      members {
        ...UserFields
      }
      guests {
        ...UserFields
      }
      lists {
        ...ListFields
      }
    }
  }
`);

export const CreateTagMutation = graphql(`
  mutation CreateTag($boardId: ID!, $name: String!, $color: String!) {
    createTag(boardId: $boardId, name: $name, color: $color) {
      id
      tags {
        ...TagFields
      }
    }
  }
`);

export const UpdateTagMutation = graphql(`
  mutation UpdateTag($boardId: ID!, $tagId: ID!, $name: String, $color: String) {
    updateTag(boardId: $boardId, tagId: $tagId, name: $name, color: $color) {
      id
      tags {
        ...TagFields
      }
    }
  }
`);

// Cards that had the tag lose it, so their tags come back too.
export const DeleteTagMutation = graphql(`
  mutation DeleteTag($boardId: ID!, $tagId: ID!) {
    deleteTag(boardId: $boardId, tagId: $tagId) {
      id
      tags {
        ...TagFields
      }
      lists {
        id
        cards {
          id
          tags {
            ...TagFields
          }
        }
      }
    }
  }
`);

export const CreateListMutation = graphql(`
  mutation CreateList($boardId: ID!, $title: String!, $color: String) {
    createList(boardId: $boardId, title: $title, color: $color) {
      id
      lists {
        ...ListFields
      }
    }
  }
`);

export const RenameListMutation = graphql(`
  mutation RenameList($id: ID!, $title: String!) {
    renameList(id: $id, title: $title) {
      id
      title
    }
  }
`);

export const UpdateListColorMutation = graphql(`
  mutation UpdateListColor($id: ID!, $color: String!) {
    updateListColor(id: $id, color: $color) {
      id
      color
    }
  }
`);

export const MoveListMutation = graphql(`
  mutation MoveList($id: ID!, $beforeId: ID, $afterId: ID) {
    moveList(id: $id, beforeId: $beforeId, afterId: $afterId) {
      id
      lists {
        id
        position
      }
    }
  }
`);

export const SortListMutation = graphql(`
  mutation SortList($id: ID!, $by: CardSort!) {
    sortList(id: $id, by: $by) {
      id
      cards {
        ...CardFields
      }
    }
  }
`);

export const MoveAllCardsMutation = graphql(`
  mutation MoveAllCards($fromListId: ID!, $toListId: ID!) {
    moveAllCards(fromListId: $fromListId, toListId: $toListId) {
      moved
      fromList {
        id
        cards {
          ...CardFields
        }
      }
      toList {
        id
        cards {
          ...CardFields
        }
      }
    }
  }
`);

/** Boards cards can be moved to, with where each one lives. */
export const MoveTargetsQuery = graphql(`
  query MoveTargets {
    moveTargets {
      id
      title
      weekOf
      project {
        id
        name
        workspace {
          id
          name
        }
      }
    }
  }
`);

/** What the Move dialog needs to know about the board cards are going to. */
export const MoveTargetBoardQuery = graphql(`
  query MoveTargetBoard($id: ID!) {
    board(id: $id) {
      id
      lists {
        id
        title
        color
      }
      tags {
        id
        name
      }
      members {
        id
      }
    }
  }
`);

export const MoveCardsToBoardMutation = graphql(`
  mutation MoveCardsToBoard(
    $cardIds: [ID!]!
    $toListId: ID
    $toBoardId: ID
    $newListTitle: String
  ) {
    moveCardsToBoard(
      cardIds: $cardIds
      toListId: $toListId
      toBoardId: $toBoardId
      newListTitle: $newListTitle
    ) {
      moved
      fromBoard {
        id
        lists {
          id
          cards {
            ...CardFields
          }
        }
      }
      toBoard {
        id
        tags {
          id
          name
          color
        }
        lists {
          ...ListFields
        }
      }
      toList {
        id
        cards {
          ...CardFields
        }
      }
    }
  }
`);

export const ArchiveListMutation = graphql(`
  mutation ArchiveList($id: ID!) {
    archiveList(id: $id) {
      id
      lists {
        id
      }
    }
  }
`);

export const CreateCardMutation = graphql(`
  mutation CreateCard(
    $listId: ID!
    $title: String!
    $description: String
    $tagIds: [ID!]
    $dueDate: String
    $priority: Priority
    $assigneeIds: [ID!]
  ) {
    createCard(
      listId: $listId
      title: $title
      description: $description
      tagIds: $tagIds
      dueDate: $dueDate
      priority: $priority
      assigneeIds: $assigneeIds
    ) {
      id
      cards {
        ...CardFields
      }
    }
  }
`);

export const ImportCardsMutation = graphql(`
  mutation ImportCards($listId: ID!, $cards: [ImportCardInput!]!) {
    importCards(listId: $listId, cards: $cards) {
      list {
        id
        cards {
          ...CardFields
        }
      }
      board {
        id
        tags {
          ...TagFields
        }
      }
    }
  }
`);

export const UpdateCardMutation = graphql(`
  mutation UpdateCard(
    $id: ID!
    $title: String
    $description: String
    $tagIds: [ID!]
    $dueDate: String
    $priority: Priority
    $assigneeIds: [ID!]
  ) {
    updateCard(
      id: $id
      title: $title
      description: $description
      tagIds: $tagIds
      dueDate: $dueDate
      priority: $priority
      assigneeIds: $assigneeIds
    ) {
      ...CardFields
    }
  }
`);

export const MoveCardMutation = graphql(`
  mutation MoveCard($id: ID!, $toListId: ID!, $beforeId: ID, $afterId: ID) {
    moveCard(id: $id, toListId: $toListId, beforeId: $beforeId, afterId: $afterId) {
      card {
        ...CardFields
      }
      fromList {
        id
        cards {
          id
          position
        }
      }
      toList {
        id
        cards {
          ...CardFields
        }
      }
    }
  }
`);

export const ArchiveCardMutation = graphql(`
  mutation ArchiveCard($id: ID!) {
    archiveCard(id: $id) {
      id
      cards {
        id
      }
    }
  }
`);

export const ArchivedCardsQuery = graphql(`
  query ArchivedCards($id: ID!) {
    board(id: $id) {
      id
      archivedCards {
        ...CardFields
        list {
          id
          title
          archived
        }
      }
    }
  }
`);

export const RestoreCardMutation = graphql(`
  mutation RestoreCard($id: ID!, $listId: ID) {
    restoreCard(id: $id, listId: $listId) {
      card {
        ...CardFields
      }
      list {
        id
        title
        cards {
          ...CardFields
        }
      }
      board {
        id
        archivedCards {
          id
        }
      }
    }
  }
`);

export const ArchivedListsQuery = graphql(`
  query ArchivedLists($id: ID!) {
    board(id: $id) {
      id
      archivedLists {
        id
        title
        archived
        cards {
          id
        }
      }
    }
  }
`);

export const RestoreListMutation = graphql(`
  mutation RestoreList($id: ID!) {
    restoreList(id: $id) {
      list {
        id
        title
        archived
      }
      board {
        id
        lists {
          ...ListFields
        }
        archivedLists {
          id
        }
      }
    }
  }
`);

export const DeleteCardMutation = graphql(`
  mutation DeleteCard($id: ID!) {
    deleteCard(id: $id) {
      deletedId
      list {
        id
        cards {
          id
        }
      }
      board {
        id
        archivedCards {
          id
        }
      }
    }
  }
`);

export const DeleteListMutation = graphql(`
  mutation DeleteList($id: ID!) {
    deleteList(id: $id) {
      deletedId
      board {
        id
        lists {
          id
        }
        archivedLists {
          id
        }
        archivedCards {
          id
        }
      }
    }
  }
`);

// ---- Workspaces and projects ----

export const WorkspaceSummaryFields = graphql(`
  fragment WorkspaceSummaryFields on Workspace {
    id
    name
    viewerIsOwner
    viewerFavorite
  }
`);

export const WorkspacesQuery = graphql(`
  query Workspaces {
    workspaces {
      ...WorkspaceSummaryFields
    }
  }
`);

export const WorkspaceQuery = graphql(`
  query Workspace($id: ID!) {
    workspace(id: $id) {
      ...WorkspaceSummaryFields
      createdAt
      owner {
        ...UserFields
      }
      members {
        ...UserFields
      }
      memberships {
        joinedAt
        user {
          id
        }
      }
      projects {
        id
        name
        boards {
          id
        }
        boardCount
      }
    }
  }
`);

/** A card as a row in a card list (home's Assigned to Me, a project's Due Soon). */
export const CardRowFields = graphql(`
  fragment CardRowFields on Card {
    ...CardFields
    createdAt
    list {
      id
      title
    }
    board {
      id
      title
      background
    }
  }
`);

export const ProjectQuery = graphql(`
  query Project($id: ID!, $timeZone: String!) {
    me {
      id
    }
    project(id: $id) {
      id
      name
      createdAt
      workspace {
        ...WorkspaceSummaryFields
      }
      boards {
        ...BoardTileFields
        createdAt
        lastActivityAt
        openCardCount
      }
      pastWeekBoards {
        ...BoardTileFields
        openCardCount
        autoArchiveAt
      }
      archivedBoards {
        ...BoardTileFields
        archivedAt
      }
      boardCount
      openCardCount
      dueCards {
        ...CardRowFields
      }
      activity(timeZone: $timeZone) {
        date
        count
      }
      priorityCounts {
        priority
        count
      }
      topContributors {
        count
        user {
          ...UserFields
        }
      }
      recentActivity {
        at
        card {
          id
          title
          board {
            id
            title
          }
        }
        activity {
          ...ActivityFields
        }
        comment {
          ...CommentFields
        }
      }
    }
  }
`);

export const SharedBoardsQuery = graphql(`
  query SharedBoards {
    sharedBoards {
      ...BoardTileFields
    }
  }
`);

export const CreateWorkspaceMutation = graphql(`
  mutation CreateWorkspace($name: String!, $template: String) {
    createWorkspace(name: $name, template: $template) {
      ...WorkspaceSummaryFields
      projects {
        id
        name
      }
    }
  }
`);

export const RenameWorkspaceMutation = graphql(`
  mutation RenameWorkspace($id: ID!, $name: String!) {
    renameWorkspace(id: $id, name: $name) {
      id
      name
    }
  }
`);

export const DeleteWorkspaceMutation = graphql(`
  mutation DeleteWorkspace($id: ID!) {
    deleteWorkspace(id: $id)
  }
`);

export const AddWorkspaceMemberMutation = graphql(`
  mutation AddWorkspaceMember($workspaceId: ID!, $email: String!) {
    addWorkspaceMember(workspaceId: $workspaceId, email: $email) {
      id
      members {
        ...UserFields
      }
      memberships {
        joinedAt
        user {
          id
        }
      }
    }
  }
`);

export const TransferWorkspaceOwnershipMutation = graphql(`
  mutation TransferWorkspaceOwnership($workspaceId: ID!, $userId: ID!) {
    transferWorkspaceOwnership(workspaceId: $workspaceId, userId: $userId) {
      id
      viewerIsOwner
      owner {
        ...UserFields
      }
    }
  }
`);

export const RemoveWorkspaceMemberMutation = graphql(`
  mutation RemoveWorkspaceMember($workspaceId: ID!, $userId: ID!) {
    removeWorkspaceMember(workspaceId: $workspaceId, userId: $userId) {
      id
      members {
        ...UserFields
      }
      memberships {
        joinedAt
        user {
          id
        }
      }
    }
  }
`);

export const CreateProjectMutation = graphql(`
  mutation CreateProject($workspaceId: ID!, $name: String!) {
    createProject(workspaceId: $workspaceId, name: $name) {
      project {
        id
        name
      }
      workspace {
        id
        projects {
          id
          name
          boards {
            id
          }
        }
      }
    }
  }
`);

export const RenameProjectMutation = graphql(`
  mutation RenameProject($id: ID!, $name: String!) {
    renameProject(id: $id, name: $name) {
      id
      name
    }
  }
`);

export const MoveProjectMutation = graphql(`
  mutation MoveProject($id: ID!, $workspaceId: ID!) {
    moveProject(id: $id, workspaceId: $workspaceId) {
      project {
        id
        workspace {
          ...WorkspaceSummaryFields
        }
      }
      from {
        id
        projects {
          id
          name
          boards {
            id
          }
        }
      }
      to {
        id
        projects {
          id
          name
          boards {
            id
          }
        }
      }
    }
  }
`);

export const DeleteProjectMutation = graphql(`
  mutation DeleteProject($id: ID!) {
    deleteProject(id: $id) {
      id
      projects {
        id
        name
        boards {
          id
        }
      }
    }
  }
`);

// ---- Comments and activity ----

export const CommentFields = graphql(`
  fragment CommentFields on Comment {
    id
    text
    createdAt
    editedAt
    via
    viewerIsAuthor
    author {
      ...UserFields
    }
  }
`);

export const ActivityFields = graphql(`
  fragment ActivityFields on CardActivity {
    id
    kind
    createdAt
    via
    from
    to
    addedTags {
      name
      color
    }
    removedTags {
      name
      color
    }
    actor {
      ...UserFields
    }
    addedUsers {
      ...UserFields
    }
    removedUsers {
      ...UserFields
    }
  }
`);

export const CardFeedQuery = graphql(`
  query CardFeed($id: ID!) {
    card(id: $id) {
      id
      comments {
        ...CommentFields
      }
      activity {
        ...ActivityFields
      }
    }
  }
`);

export const AddCommentMutation = graphql(`
  mutation AddComment($cardId: ID!, $text: String!) {
    addComment(cardId: $cardId, text: $text) {
      id
      comments {
        ...CommentFields
      }
    }
  }
`);

export const UpdateCommentMutation = graphql(`
  mutation UpdateComment($id: ID!, $text: String!) {
    updateComment(id: $id, text: $text) {
      ...CommentFields
    }
  }
`);

export const DeleteCommentMutation = graphql(`
  mutation DeleteComment($id: ID!) {
    deleteComment(id: $id) {
      id
      comments {
        ...CommentFields
      }
    }
  }
`);

export const MeQuery = graphql(`
  query Me {
    me {
      ...UserFields
      startPage
    }
  }
`);

export const SetStartPageMutation = graphql(`
  mutation SetStartPage($page: StartPage!) {
    setStartPage(page: $page) {
      id
      startPage
    }
  }
`);

// ---- Favorites ----

export const FavoritesFields = graphql(`
  fragment FavoritesFields on User {
    id
    favoriteBoards {
      ...BoardTileFields
    }
    favoriteWorkspaces {
      ...WorkspaceSummaryFields
    }
  }
`);

export const FavoritesQuery = graphql(`
  query Favorites {
    me {
      ...FavoritesFields
    }
  }
`);

export const SetBoardFavoriteMutation = graphql(`
  mutation SetBoardFavorite($boardId: ID!, $favorite: Boolean!) {
    setBoardFavorite(boardId: $boardId, favorite: $favorite) {
      board {
        id
        viewerFavorite
      }
      me {
        ...FavoritesFields
      }
    }
  }
`);

export const SetWorkspaceFavoriteMutation = graphql(`
  mutation SetWorkspaceFavorite($workspaceId: ID!, $favorite: Boolean!) {
    setWorkspaceFavorite(workspaceId: $workspaceId, favorite: $favorite) {
      workspace {
        id
        viewerFavorite
      }
      me {
        ...FavoritesFields
      }
    }
  }
`);

// ---- Home ----

export const HomeQuery = graphql(`
  query Home($timeZone: String!) {
    assignedCardCount
    myActivity(timeZone: $timeZone) {
      date
      count
    }
    me {
      id
      name
      email
      ...FavoritesFields
    }
    workspaces {
      ...WorkspaceSummaryFields
      members {
        id
      }
      projects {
        id
      }
    }
    recentBoards {
      ...BoardTileFields
      lastActivityAt
      project {
        id
        name
        workspace {
          id
          name
        }
      }
    }
    assignedCards {
      ...CardRowFields
    }
    sharedBoards {
      ...BoardTileFields
    }
  }
`);
